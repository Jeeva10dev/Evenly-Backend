import express from "express";
import { verifyToken } from "../middleware/auth.js";
import User from "../models/User.js";
import Expense from "../models/Expense.js";
import Settlement from "../models/Settlement.js";
import bcrypt from "bcryptjs";
import multer from "multer";
import path from "path";

// Password validation helper
function isStrongPassword(password) {
  // At least 8 chars, 1 number, 1 uppercase, 1 lowercase, 1 special char
  return /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z\d]).{8,}$/.test(password);
}

// Multer setup for profile pic upload
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, "uploads/profilePics/");
  },
  filename: function (req, file, cb) {
    const ext = path.extname(file.originalname);
    cb(null, req.user.id + "_" + Date.now() + ext);
  },
});
const upload = multer({ storage });

const router = express.Router();

// GET /api/users/current
router.get("/current", verifyToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select("name email profilePic aiConsent").lean();
    if (!user) return res.status(404).json({ msg: "User not found" });
    res.json({ 
      id: user._id, 
      _id: user._id,
      name: user.name, 
      email: user.email, 
      imageUrl: user.profilePic || user.imageUrl || null,
      aiConsent: user.aiConsent ?? false
    });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

// GET /api/users?search=alice
router.get("/", verifyToken, async (req, res) => {
  try {
    const q = (req.query.search || "").trim();
    if (q.length < 2) return res.json({ users: [] });
    const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const users = await User.find({ $or: [{ name: regex }, { email: regex }] })
      .select("name email imageUrl")
      .limit(10)
      .lean();
    res.json({ users: users.map((u) => ({ id: u._id, name: u.name, email: u.email, imageUrl: u.profilePic || u.imageUrl || null })) });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

export default router;


// GET /api/users/:id/expenses -> person detail: expenses + settlements + balance
router.get("/:id/expenses", verifyToken, async (req, res) => {
  try {
    const me = req.user.id;
    const { id: otherUserId } = req.params;

    if (String(me) === String(otherUserId)) {
      return res.status(400).json({ msg: "Use dashboard for your own expenses" });
    }

    const other = await User.findById(otherUserId).select("name email imageUrl").lean();
    if (!other) return res.status(404).json({ msg: "User not found" });

    // Personal expenses only (no groupId)
    const personalSelector = { $or: [{ groupId: null }, { groupId: { $exists: false } }] };

    const expensesIPaid = await Expense.find({ paidByUserId: me, ...personalSelector }).lean();
    const expensesTheyPaid = await Expense.find({ paidByUserId: otherUserId, ...personalSelector }).lean();
    const expenses = [...expensesIPaid, ...expensesTheyPaid]
      .filter((exp) => {
        const involvesMe = String(exp.paidByUserId) === String(me) || exp.splits.some((s) => String(s.userId) === String(me));
        const involvesThem = String(exp.paidByUserId) === String(otherUserId) || exp.splits.some((s) => String(s.userId) === String(otherUserId));
        return involvesMe && involvesThem;
      });

    // Settlements between the two of you (personal only)
    const settlements = await Settlement.find({
      ...personalSelector,
      $or: [
        { paidByUserId: me, receivedByUserId: otherUserId },
        { paidByUserId: otherUserId, receivedByUserId: me },
      ],
    }).lean();

    // Compute net balance (positive => they owe you, negative => you owe them)
    let balance = 0;
    for (const exp of expenses) {
      const payer = String(exp.paidByUserId);
      for (const s of exp.splits) {
        const debtor = String(s.userId);
        if (!s.paid && ((payer === String(me) && debtor === String(otherUserId)) || (payer === String(otherUserId) && debtor === String(me)))) {
          const amount = Number(s.amount) || 0;
          if (payer === String(me)) balance += amount; // they owe me
          else balance -= amount; // I owe them
        }
      }
    }

    for (const st of settlements) {
      const amount = Number(st.amount) || 0;
      if (String(st.paidByUserId) === String(otherUserId)) balance += amount; // they paid me
      else balance -= amount; // I paid them
    }

    res.json({
      otherUser: { id: other._id, name: other.name, email: other.email,  imageUrl: other.profilePic || other.imageUrl || null },
      expenses,
      settlements,
      balance,
    });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

// POST /api/users/change-password
router.post("/change-password", verifyToken, async (req, res) => {
  try {
    const { oldPassword, newPassword } = req.body;
    if (!oldPassword || !newPassword) {
      return res.status(400).json({ msg: "Old and new password required" });
    }
    if (oldPassword === newPassword) {
      return res.status(400).json({ msg: "New password cannot be same as old password" });
    }
    if (!isStrongPassword(newPassword)) {
      return res.status(400).json({ msg: "Password must be at least 8 characters, include a number, uppercase, lowercase, and special character" });
    }
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ msg: "User not found" });
    if (!user.password) return res.status(400).json({ msg: "Password change not allowed for social login users" });
    const isMatch = await bcrypt.compare(oldPassword, user.password);
    if (!isMatch) return res.status(400).json({ msg: "Old password is incorrect" });
    user.password = await bcrypt.hash(newPassword, 10);
    await user.save();
    res.json({ msg: "Password changed successfully" });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

// POST /api/users/profile-pic
router.post("/profile-pic", verifyToken, upload.single("profilePic"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ msg: "No file uploaded" });
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ msg: "User not found" });
    user.profilePic = `/uploads/profilePics/${req.file.filename}`;
    await user.save();
    res.json({ msg: "Profile picture updated", imageUrl: user.profilePic });
  } catch (err) {
    res.status(500).json({ msg: err.message });
  }
});

// PATCH /api/users/ai-consent
router.patch('/ai-consent', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const { aiConsent } = req.body;
    await User.findByIdAndUpdate(userId, { aiConsent });
    res.json({ msg: 'AI consent updated', aiConsent });
  } catch (err) {
    res.status(500).json({ msg: 'Failed to update AI consent' });
  }
});