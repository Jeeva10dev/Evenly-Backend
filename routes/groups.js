import express from "express";
import { verifyToken } from "../middleware/auth.js";
import Group from "../models/Group.js";
import Expense from "../models/Expense.js";
import Settlement from "../models/Settlement.js";
import User from "../models/User.js";

const router = express.Router();

// GET /api/groups -> groups for current user (no members detail)
// GET /api/groups/:groupId -> selected group + member details + list
router.get("/", verifyToken, async (req, res) => {
  try {
    const me = req.user.id;
    const groups = await Group.find({ "members.userId": me }).lean();
    const shaped = groups.map((g) => ({
      id: g._id,
      name: g.name,
      description: g.description,
      memberCount: (g.members || []).length,
    }));
    res.json({ selectedGroup: null, groups: shaped });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

router.get("/:groupId", verifyToken, async (req, res) => {
  try {
    const me = req.user.id;
    const { groupId } = req.params;
    const group = await Group.findById(groupId).lean();
    if (!group) return res.status(404).json({ msg: "Group not found" });
    if (!group.members.some((m) => String(m.userId) === String(me))) {
      return res.status(403).json({ msg: "You are not a member of this group" });
    }

    const memberUsers = await User.find({ _id: { $in: group.members.map((m) => m.userId) } })
      .select("name email imageUrl")
      .lean();
    const memberDetails = group.members
      .map((m) => {
        const u = memberUsers.find((x) => String(x._id) === String(m.userId));
        if (!u) return null;
        return { id: u._id, name: u.name, email: u.email, imageUrl: u.imageUrl, role: m.role };
      })
      .filter(Boolean);

    const groups = await Group.find({ "members.userId": me }).lean();
    const list = groups.map((g) => ({ id: g._id, name: g.name, description: g.description, memberCount: (g.members || []).length }));

    res.json({
      selectedGroup: {
        id: group._id,
        name: group.name,
        description: group.description,
        createdBy: group.createdBy,
        members: memberDetails,
      },
      groups: list,
    });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

// GET /api/groups/:groupId/expenses -> expenses + settlements + balances
router.get("/:groupId/expenses", verifyToken, async (req, res) => {
  try {
    const me = req.user.id;
    const { groupId } = req.params;
    const group = await Group.findById(groupId).lean();
    if (!group) return res.status(404).json({ msg: "Group not found" });
    if (!group.members.some((m) => String(m.userId) === String(me))) {
      return res.status(403).json({ msg: "You are not a member of this group" });
    }

    const expenses = await Expense.find({ groupId }).lean();
    const settlements = await Settlement.find({ groupId }).lean();

    const memberIds = group.members.map((m) => String(m.userId));
    const totals = Object.fromEntries(memberIds.map((id) => [id, 0]));
    const ledger = {};
    memberIds.forEach((a) => {
      ledger[a] = {};
      memberIds.forEach((b) => {
        if (a !== b) ledger[a][b] = 0;
      });
    });

    for (const exp of expenses) {
      const payer = String(exp.paidByUserId);
      for (const s of exp.splits) {
        if (String(s.userId) === payer || s.paid) continue;
        const debtor = String(s.userId);
        const amt = Number(s.amount);
        totals[payer] += amt;
        totals[debtor] -= amt;
        ledger[debtor][payer] += amt;
      }
    }

    for (const st of settlements) {
      const paidBy = String(st.paidByUserId);
      const receivedBy = String(st.receivedByUserId);
      const amt = Number(st.amount);
      totals[paidBy] += amt;
      totals[receivedBy] -= amt;
      if (ledger[paidBy] && ledger[paidBy][receivedBy] !== undefined) {
        ledger[paidBy][receivedBy] -= amt;
      }
    }

    memberIds.forEach((a) => {
      memberIds.forEach((b) => {
        if (a >= b) return;
        const diff = (ledger[a][b] || 0) - (ledger[b][a] || 0);
        if (diff > 0) {
          ledger[a][b] = diff;
          ledger[b][a] = 0;
        } else if (diff < 0) {
          ledger[b][a] = -diff;
          ledger[a][b] = 0;
        } else {
          ledger[a][b] = 0;
          ledger[b][a] = 0;
        }
      });
    });

    const users = await User.find({ _id: { $in: memberIds } })
      .select("name imageUrl")
      .lean();
    const userLookupMap = Object.fromEntries(
      users.map((u) => [String(u._id), { id: u._id, name: u.name, imageUrl: u.imageUrl }])
    );

    const balances = memberIds.map((id) => ({
      ...userLookupMap[id],
      totalBalance: totals[id],
      owes: Object.entries(ledger[id])
        .filter(([, v]) => v > 0)
        .map(([to, amount]) => ({ to, amount })),
      owedBy: memberIds
        .filter((other) => (ledger[other] && ledger[other][id] > 0))
        .map((other) => ({ from: other, amount: ledger[other][id] })),
    }));

    res.json({
      group: { id: group._id, name: group.name, description: group.description },
      members: Object.values(userLookupMap),
      expenses,
      settlements,
      balances,
      userLookupMap,
    });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

export default router;


