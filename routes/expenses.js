import express from "express";
import { verifyToken } from "../middleware/auth.js";
import Expense from "../models/Expense.js";
import Group from "../models/Group.js";
import Settlement from "../models/Settlement.js";

const router = express.Router();

// POST /api/expenses -> create expense
router.post("/", verifyToken, async (req, res) => {
  try {
    const currentUserId = req.user.id;
    const {
      description,
      amount,
      category,
      date,
      paidByUserId,
      splitType,
      splits,
      groupId,
    } = req.body;

    if (!description || !amount || !date || !paidByUserId || !splitType || !splits) {
      return res.status(400).json({ msg: "Missing required fields" });
    }

    if (groupId) {
      const group = await Group.findById(groupId).lean();
      if (!group) return res.status(404).json({ msg: "Group not found" });
      const isMember = group.members.some((m) => String(m.userId) === String(currentUserId));
      if (!isMember) return res.status(403).json({ msg: "You are not a member of this group" });
    }

    const totalSplit = splits.reduce((s, x) => s + Number(x.amount || 0), 0);
    if (Math.abs(totalSplit - Number(amount)) > 0.01) {
      return res.status(400).json({ msg: "Split amounts must add up to total amount" });
    }

    const expense = await Expense.create({
      description,
      amount,
      category: category || "Other",
      date,
      paidByUserId,
      splitType,
      splits,
      groupId: groupId || null,
      createdBy: currentUserId,
    });

    res.status(201).json({ id: expense._id });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

// GET /api/expenses/between/:userId -> expenses & settlements between current user and other
router.get("/between/:userId", verifyToken, async (req, res) => {
  try {
    const me = req.user.id;
    const otherId = req.params.userId;
    if (String(me) === String(otherId)) return res.status(400).json({ msg: "Cannot query yourself" });

    // candidate expenses: personal only where either user is payer
    const candidate = await Expense.find({
      $or: [
        { paidByUserId: me },
        { paidByUserId: otherId },
      ],
      $or: [{ groupId: null }, { groupId: { $exists: false } }],
    }).lean();

    const expenses = candidate
      .filter((e) => {
        const meInSplits = e.splits.some((s) => String(s.userId) === String(me));
        const themInSplits = e.splits.some((s) => String(s.userId) === String(otherId));
        const meInvolved = String(e.paidByUserId) === String(me) || meInSplits;
        const themInvolved = String(e.paidByUserId) === String(otherId) || themInSplits;
        return meInvolved && themInvolved;
      })
      .sort((a, b) => b.date - a.date);

    const settlements = await Settlement.find({
      $or: [
        { paidByUserId: me, receivedByUserId: otherId },
        { paidByUserId: otherId, receivedByUserId: me },
      ],
      $or: [{ groupId: null }, { groupId: { $exists: false } }],
    })
      .lean()
      .then((docs) => docs.sort((a, b) => b.date - a.date));

    let balance = 0;
    for (const e of expenses) {
      if (String(e.paidByUserId) === String(me)) {
        const split = e.splits.find((s) => String(s.userId) === String(otherId) && !s.paid);
        if (split) balance += split.amount;
      } else {
        const split = e.splits.find((s) => String(s.userId) === String(me) && !s.paid);
        if (split) balance -= split.amount;
      }
    }
    for (const s of settlements) {
      if (String(s.paidByUserId) === String(me)) balance += s.amount; else balance -= s.amount;
    }

    res.json({ expenses, settlements, otherUserId: otherId, balance });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

// DELETE /api/expenses/:id -> delete expense with related settlement cleanup
router.delete("/:id", verifyToken, async (req, res) => {
  try {
    const currentUserId = req.user.id;
    const { id } = req.params;

    const expense = await Expense.findById(id);
    if (!expense) return res.status(404).json({ msg: "Expense not found" });
    if (
      String(expense.createdBy) !== String(currentUserId) &&
      String(expense.paidByUserId) !== String(currentUserId)
    ) {
      return res.status(403).json({ msg: "You don't have permission to delete this expense" });
    }

    const relatedSettlements = await Settlement.find({
      relatedExpenseIds: id,
    });

    for (const st of relatedSettlements) {
      const updated = (st.relatedExpenseIds || []).filter((x) => String(x) !== String(id));
      if (updated.length === 0) {
        await Settlement.deleteOne({ _id: st._id });
      } else {
        await Settlement.updateOne({ _id: st._id }, { $set: { relatedExpenseIds: updated } });
      }
    }

    await Expense.deleteOne({ _id: id });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

export default router;


