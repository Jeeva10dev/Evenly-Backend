import express from "express";
import { verifyToken } from "../middleware/auth.js";
import Expense from "../models/Expense.js";
import Group from "../models/Group.js";
import User from "../models/User.js";

const router = express.Router();

// GET /api/contacts -> { users: [...], groups: [...] }
router.get("/", verifyToken, async (req, res) => {
  try {
    const currentUserId = req.user.id;

    // 1. Personal expenses (no groupId) where you are payer
    const youPaid = await Expense.find({
      paidByUserId: currentUserId,
      $or: [{ groupId: null }, { groupId: { $exists: false } }],
    }).lean();

    // 2. Personal expenses not paid by you but you are in splits
    const notYouPaid = await Expense.find({
      $or: [{ groupId: null }, { groupId: { $exists: false } }],
      paidByUserId: { $ne: currentUserId },
      "splits.userId": currentUserId,
    }).lean();

    const personalExpenses = [...youPaid, ...notYouPaid];

    const contactIds = new Set();
    for (const exp of personalExpenses) {
      if (String(exp.paidByUserId) !== String(currentUserId)) {
        contactIds.add(String(exp.paidByUserId));
      }
      for (const s of exp.splits) {
        if (String(s.userId) !== String(currentUserId)) {
          contactIds.add(String(s.userId));
        }
      }
    }

    const users = await User.find({ _id: { $in: [...contactIds] } })
      .select("name email imageUrl")
      .lean();

    const userContacts = users
      .map((u) => ({
        id: u._id,
        name: u.name,
        email: u.email,
        imageUrl: u.imageUrl,
        type: "user",
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    // Groups where current user is a member
    const groups = await Group.find({ "members.userId": currentUserId })
      .select("name description members")
      .lean();

    const groupContacts = groups
      .map((g) => ({
        id: g._id,
        name: g.name,
        description: g.description,
        memberCount: g.members?.length || 0,
        type: "group",
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    res.json({ users: userContacts, groups: groupContacts });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

// POST /api/contacts/groups -> create a group
router.post("/groups", verifyToken, async (req, res) => {
  try {
    const currentUserId = req.user.id;
    const { name, description, members } = req.body; // members: [userId]

    if (!name || !String(name).trim()) {
      return res.status(400).json({ msg: "Group name cannot be empty" });
    }

    const uniqueMemberIds = new Set((members || []).map(String));
    uniqueMemberIds.add(String(currentUserId));

    // Validate users exist
    const users = await User.find({ _id: { $in: [...uniqueMemberIds] } })
      .select("_id")
      .lean();
    if (users.length !== uniqueMemberIds.size) {
      return res.status(400).json({ msg: "One or more users not found" });
    }

    const group = await Group.create({
      name: String(name).trim(),
      description: String(description || "").trim(),
      createdBy: currentUserId,
      members: [...uniqueMemberIds].map((id) => ({
        userId: id,
        role: String(id) === String(currentUserId) ? "admin" : "member",
        joinedAt: Date.now(),
      })),
    });

    res.status(201).json({ id: group._id });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

export default router;


