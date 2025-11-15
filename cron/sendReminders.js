const Expense = require("../models/Expense");
const { sendEmail } = require('./mailer');

async function sendRemindersEmail(user) {
  console.log("[sendRemindersEmail] Called for user:", user?.email, user?._id);
  let expenses;
  try {
    expenses = await Expense.find({ "splits.paid": false }).populate(
      "splits.userId paidByUserId"
    );
    console.log("[sendRemindersEmail] expenses count:", expenses.length);
  } catch (err) {
    console.error("[sendRemindersEmail] Error fetching expenses:", err);
    throw err;
  }
  const reminders = [];
  expenses.forEach((expense) => {
    expense.splits.forEach((split) => {
      if (!split.paid && split.userId._id.equals(user._id)) {
        reminders.push(`
          <tr>
            <td>${expense.paidByUserId?.name || "Unknown"}</td>
            <td>${expense.description}</td>
            <td>$${split.amount}</td>
          </tr>
        `);
      }
    });
  });
  console.log("[sendRemindersEmail] reminders count:", reminders.length);
  if (reminders.length) {
    const html = `
      <h2>Payment Reminder</h2>
      <p>Hi ${user.name}, you have the following outstanding balances:</p>
      <table border="1" cellpadding="5" cellspacing="0">
        <thead>
          <tr><th>Paid By</th><th>Description</th><th>Amount</th></tr>
        </thead>
        <tbody>
          ${reminders.join("")}
        </tbody>
      </table>
      <p>Please settle up soon. Thank you!</p>
    `;
    try {
      console.log("[sendRemindersEmail] Email HTML sent:", html);
      await sendEmail(user.email, "You Have Pending Payments", html);
      console.log("[sendRemindersEmail] Email sent to:", user.email);
      return true;
    } catch (err) {
      console.error("[sendRemindersEmail] Error sending email:", err);
      throw err;
    }
  }
  console.log("[sendRemindersEmail] No reminders to send for user.");
  return false;
}

module.exports = { sendRemindersEmail };
