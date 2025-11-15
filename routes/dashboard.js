import express from "express";
import { verifyToken } from "../middleware/auth.js";
import Expense from "../models/Expense.js";
import Settlement from "../models/Settlement.js";
import Group from "../models/Group.js";
import { sendInsightsEmail, sendRemindersEmail } from "../cron/cronJobs.js";
import User from "../models/User.js";

const router = express.Router();
// POST /api/dashboard/send-insights
router.post("/send-insights", verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ msg: "User not found" });
    await sendInsightsEmail(user);
    res.json({ msg: "Insights email sent" });
  } catch (err) {
    res.status(500).json({ msg: "Failed to send insights email" });
  }
});

// POST /api/dashboard/send-reminders
router.post("/send-reminders", verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ msg: "User not found" });
    await sendRemindersEmail(user);
    res.json({ msg: "Reminders email sent" });
  } catch (err) {
    res.status(500).json({ msg: "Failed to send reminders email" });
  }
});

// GET /api/dashboard/balances -> youOwe, youAreOwed, totalBalance, oweDetails
router.get("/balances", verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const allExpenses = await Expense.find({ $or: [{ groupId: null }, { groupId: { $exists: false } }] }).lean();
    const expenses = allExpenses.filter(
      (e) => String(e.paidByUserId) === String(userId) || e.splits.some((s) => String(s.userId) === String(userId))
    );

    let youOwe = 0;
    let youAreOwed = 0;
    const balanceByUser = {};

    for (const e of expenses) {
      const isPayer = String(e.paidByUserId) === String(userId);
      const mySplit = e.splits.find((s) => String(s.userId) === String(userId));
      if (isPayer) {
        for (const s of e.splits) {
          if (String(s.userId) === String(userId) || s.paid) continue;
          youAreOwed += Number(s.amount);
          (balanceByUser[String(s.userId)] ||= { owed: 0, owing: 0 }).owed += Number(s.amount);
        }
      } else if (mySplit && !mySplit.paid) {
        youOwe += Number(mySplit.amount);
        (balanceByUser[String(e.paidByUserId)] ||= { owed: 0, owing: 0 }).owing += Number(mySplit.amount);
      }
    }

    const settlements = await Settlement.find({ $or: [{ groupId: null }, { groupId: { $exists: false } }] }).lean();
    const relevantSettlements = settlements.filter(
      (s) => String(s.paidByUserId) === String(userId) || String(s.receivedByUserId) === String(userId)
    );

    for (const s of relevantSettlements) {
      if (String(s.paidByUserId) === String(userId)) {
        youOwe -= Number(s.amount);
        (balanceByUser[String(s.receivedByUserId)] ||= { owed: 0, owing: 0 }).owing -= Number(s.amount);
      } else {
        youAreOwed -= Number(s.amount);
        (balanceByUser[String(s.paidByUserId)] ||= { owed: 0, owing: 0 }).owed -= Number(s.amount);
      }
    }

    const youOweList = [];
    const youAreOwedByList = [];
    for (const [uid, { owed, owing }] of Object.entries(balanceByUser)) {
      const net = owed - owing;
      if (net === 0) continue;
      // Fallback: fetch via mongoose User model without introducing a circular dep
      let name, imageUrl;
      try {
        const User = (await import("../models/User.js")).default;
        const u = await User.findById(uid).select("name imageUrl").lean();
        name = u?.name;
        imageUrl = u?.imageUrl;
      } catch {}
      if (net > 0) {
        youAreOwedByList.push({ userId: uid, name, imageUrl, amount: net });
      } else {
        youOweList.push({ userId: uid, name, imageUrl, amount: Math.abs(net) });
      }
    }

    res.json({
      youOwe,
      youAreOwed,
      totalBalance: youAreOwed - youOwe,
      oweDetails: {
        youOwe: youOweList.filter((x) => x.amount).sort((a, b) => b.amount - a.amount),
        youAreOwedBy: youAreOwedByList.filter((x) => x.amount).sort((a, b) => b.amount - a.amount),
      },
    });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

// GET /api/dashboard/total-spent -> number
router.get("/total-spent", verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const currentYear = new Date().getFullYear();
    const startOfYear = new Date(currentYear, 0, 1).getTime();
    const expenses = await Expense.find({ date: { $gte: startOfYear } }).lean();
    const userExpenses = expenses.filter(
      (e) => String(e.paidByUserId) === String(userId) || e.splits.some((s) => String(s.userId) === String(userId))
    );
    const total = userExpenses.reduce((sum, e) => {
      const split = e.splits.find((s) => String(s.userId) === String(userId));
      return sum + (split ? Number(split.amount) : 0);
    }, 0);
    res.json(total);
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

// GET /api/dashboard/monthly-spending -> [{month, total}]
router.get("/monthly-spending", verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const currentYear = new Date().getFullYear();
    const startOfYear = new Date(currentYear, 0, 1).getTime();
    const allExpenses = await Expense.find({ date: { $gte: startOfYear } }).lean();
    const userExpenses = allExpenses.filter(
      (e) => String(e.paidByUserId) === String(userId) || e.splits.some((s) => String(s.userId) === String(userId))
    );

    const monthlyTotals = {};
    for (let i = 0; i < 12; i++) {
      const monthDate = new Date(currentYear, i, 1);
      monthlyTotals[monthDate.getTime()] = 0;
    }

    userExpenses.forEach((e) => {
      const d = new Date(e.date);
      const monthStart = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
      const split = e.splits.find((s) => String(s.userId) === String(userId));
      if (split) monthlyTotals[monthStart] = (monthlyTotals[monthStart] || 0) + Number(split.amount);
    });

    const result = Object.entries(monthlyTotals)
      .map(([month, total]) => ({ month: Number(month), total }))
      .sort((a, b) => a.month - b.month);

    res.json(result);
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

// GET /api/dashboard/groups -> groups for current user with balance
router.get("/groups", verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const groups = await Group.find({}).lean();
    const myGroups = groups.filter((g) => (g.members || []).some((m) => String(m.userId) === String(userId)));

    const enhanced = await Promise.all(
      myGroups.map(async (group) => {
        const expenses = await Expense.find({ groupId: group._id }).lean();
        const settlements = await Settlement.find({
          groupId: group._id,
          $or: [{ paidByUserId: userId }, { receivedByUserId: userId }],
        }).lean();

        let balance = 0;
        expenses.forEach((e) => {
          if (String(e.paidByUserId) === String(userId)) {
            e.splits.forEach((s) => {
              if (String(s.userId) !== String(userId) && !s.paid) balance += Number(s.amount);
            });
          } else {
            const split = e.splits.find((s) => String(s.userId) === String(userId) && !s.paid);
            if (split) balance -= Number(split.amount);
          }
        });

        settlements.forEach((st) => {
          if (String(st.paidByUserId) === String(userId)) balance += Number(st.amount);
          else balance -= Number(st.amount);
        });

        // Fetch full user details for each member
        const memberIds = (group.members || []).map(m => m.userId);
        const memberUsers = await User.find({ _id: { $in: memberIds } }).select("name email imageUrl").lean();
        const members = (group.members || []).map(m => {
          const u = memberUsers.find(x => String(x._id) === String(m.userId));
          return u ? { id: u._id, name: u.name, email: u.email, imageUrl: u.imageUrl, role: m.role } : null;
        }).filter(Boolean);

        return { ...group, id: group._id, balance, members };
      })
    );

    res.json(enhanced);
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

export default router;
