import express from "express";
import { verifyToken } from "../middleware/auth.js";
import Settlement from "../models/Settlement.js";
import Group from "../models/Group.js";
import Expense from "../models/Expense.js";
import User from "../models/User.js";

const router = express.Router();

// POST /api/settlements -> create settlement
router.post("/", verifyToken, async (req, res) => {
  try {
    const caller = req.user.id;
    const { amount, note, paidByUserId, receivedByUserId, groupId, relatedExpenseIds } = req.body;

    if (!(amount > 0)) return res.status(400).json({ msg: "Amount must be positive" });
    if (String(paidByUserId) === String(receivedByUserId)) {
      return res.status(400).json({ msg: "Payer and receiver cannot be the same user" });
    }
    if (String(caller) !== String(paidByUserId) && String(caller) !== String(receivedByUserId)) {
      return res.status(403).json({ msg: "You must be either the payer or the receiver" });
    }

    if (groupId) {
      const group = await Group.findById(groupId).lean();
      if (!group) return res.status(404).json({ msg: "Group not found" });
      const isMember = (uid) => group.members.some((m) => String(m.userId) === String(uid));
      if (!isMember(paidByUserId) || !isMember(receivedByUserId)) {
        return res.status(400).json({ msg: "Both parties must be members of the group" });
      }
    }

    const settlement = await Settlement.create({
      amount,
      note,
      paidByUserId,
      receivedByUserId,
      groupId: groupId || null,
      relatedExpenseIds,
      createdBy: caller,
    });

    res.status(201).json({ id: settlement._id });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

// GET /api/settlements/data?entityType=user|group&entityId=...
router.get("/data", verifyToken, async (req, res) => {
  try {
    const me = req.user.id;
    const { entityType, entityId } = req.query;

    if (entityType === "user") {
      const other = await User.findById(entityId).lean();
      if (!other) return res.status(404).json({ msg: "User not found" });

      const myExpenses = await Expense.find({ paidByUserId: me, $or: [{ groupId: null }, { groupId: { $exists: false } }] }).lean();
      const theirExpenses = await Expense.find({ paidByUserId: entityId, $or: [{ groupId: null }, { groupId: { $exists: false } }] }).lean();
      const expenses = [...myExpenses, ...theirExpenses];

      let owed = 0;
      let owing = 0;
      for (const exp of expenses) {
        const involvesMe = String(exp.paidByUserId) === String(me) || exp.splits.some((s) => String(s.userId) === String(me));
        const involvesThem = String(exp.paidByUserId) === String(entityId) || exp.splits.some((s) => String(s.userId) === String(entityId));
        if (!involvesMe || !involvesThem) continue;

        if (String(exp.paidByUserId) === String(me)) {
          const split = exp.splits.find((s) => String(s.userId) === String(entityId) && !s.paid);
          if (split) owed += Number(split.amount);
        }
        if (String(exp.paidByUserId) === String(entityId)) {
          const split = exp.splits.find((s) => String(s.userId) === String(me) && !s.paid);
          if (split) owing += Number(split.amount);
        }
      }

      const mySettlements = await Settlement.find({ paidByUserId: me, $or: [{ groupId: null }, { groupId: { $exists: false } }] }).lean();
      const theirSettlements = await Settlement.find({ paidByUserId: entityId, $or: [{ groupId: null }, { groupId: { $exists: false } }] }).lean();
      const settlements = [...mySettlements, ...theirSettlements];

      for (const st of settlements) {
        if (String(st.paidByUserId) === String(me)) {
          owing = Math.max(0, owing - Number(st.amount));
        } else {
          owed = Math.max(0, owed - Number(st.amount));
        }
      }

      return res.json({
        type: "user",
        counterpart: { userId: other._id, name: other.name, email: other.email, imageUrl: other.imageUrl },
        youAreOwed: owed,
        youOwe: owing,
        netBalance: owed - owing,
      });
    } else if (entityType === "group") {
      const group = await Group.findById(entityId).lean();
      if (!group) return res.status(404).json({ msg: "Group not found" });
      if (!group.members.some((m) => String(m.userId) === String(me))) {
        return res.status(403).json({ msg: "You are not a member of this group" });
      }

      const expenses = await Expense.find({ groupId: entityId }).lean();
      const balances = {};
      group.members.forEach((m) => {
        if (String(m.userId) !== String(me)) balances[String(m.userId)] = { owed: 0, owing: 0 };
      });

      for (const exp of expenses) {
        if (String(exp.paidByUserId) === String(me)) {
          exp.splits.forEach((split) => {
            if (String(split.userId) !== String(me) && !split.paid) {
              balances[String(split.userId)].owed += Number(split.amount);
            }
          });
        } else if (balances[String(exp.paidByUserId)]) {
          const split = exp.splits.find((s) => String(s.userId) === String(me) && !s.paid);
          if (split) balances[String(exp.paidByUserId)].owing += Number(split.amount);
        }
      }

      const settlements = await Settlement.find({ groupId: entityId }).lean();
      for (const st of settlements) {
        if (String(st.paidByUserId) === String(me) && balances[String(st.receivedByUserId)]) {
          balances[String(st.receivedByUserId)].owing = Math.max(0, balances[String(st.receivedByUserId)].owing - Number(st.amount));
        }
        if (String(st.receivedByUserId) === String(me) && balances[String(st.paidByUserId)]) {
          balances[String(st.paidByUserId)].owed = Math.max(0, balances[String(st.paidByUserId)].owed - Number(st.amount));
        }
      }

      const users = await User.find({ _id: { $in: Object.keys(balances) } }).select("name imageUrl").lean();
      const list = Object.keys(balances).map((uid) => {
        const m = users.find((u) => String(u._id) === String(uid));
        const { owed, owing } = balances[uid];
        return { userId: uid, name: m?.name || "Unknown", imageUrl: m?.imageUrl, youAreOwed: owed, youOwe: owing, netBalance: owed - owing };
      });

      return res.json({ type: "group", group: { id: group._id, name: group.name, description: group.description }, balances: list });
    }

    res.status(400).json({ msg: "Invalid entityType; expected 'user' or 'group'" });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

export default router;


