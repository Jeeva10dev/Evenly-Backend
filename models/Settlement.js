const mongoose = require("mongoose");

const SettlementSchema = new mongoose.Schema(
  {
    amount: { type: Number, required: true },
    note: { type: String },
    date: { type: Number, default: () => Date.now() },
    paidByUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    receivedByUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    groupId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Group",
      default: null,
    },
    relatedExpenseIds: {
      type: [mongoose.Schema.Types.ObjectId],
      ref: "Expense",
      default: undefined,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Settlement", SettlementSchema);
