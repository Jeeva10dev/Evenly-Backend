require("dotenv").config({ path: "../.env" });
const mongoose = require("mongoose");
const readline = require("readline");
const Expense = require("../models/Expense");
const User = require("../models/User");
const { GoogleGenerativeAI } = require("@google/generative-ai");

// --- MongoDB connection ---
mongoose.connect("mongodb://localhost:27017/Evenly", {
  useNewUrlParser: true,
  useUnifiedTopology: true,
});
mongoose.connection.once("open", () => {
  console.log("✅ MongoDB connected");

  // --- Read email input ---
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  rl.question("Enter email to test: ", async (email) => {
    try {
      const user = await User.findOne({ email });
      if (!user) {
        console.log("❌ User not found in DB");
        rl.close();
        process.exit(0);
      }

      /* ---------------- Payment Reminder Preview ---------------- */
      console.log("\n=== Payment Reminder Preview ===");

      const expenses = await Expense.find({ "splits.paid": false }).populate(
        "splits.userId paidByUserId"
      );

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
        console.log(html);
      } else {
        console.log("No outstanding payments for this user.");
      }

      /* ---------------- Monthly Insights Preview ---------------- */
      console.log("\n=== Monthly Insights Preview ===");

      const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
      const model = genAI.getGenerativeModel({ model: "gemini-2.0-flash" });

      const start = new Date();
      start.setDate(1);
      start.setHours(0, 0, 0, 0);
      const end = new Date(start);
      end.setMonth(end.getMonth() + 1);

      const monthExpenses = await Expense.find({
        paidByUserId: user._id,
        date: { $gte: start.getTime(), $lt: end.getTime() },
      });

      if (monthExpenses.length) {
        const expenseData = {
          expenses: monthExpenses,
          totalSpent: monthExpenses.reduce((sum, e) => sum + e.amount, 0),
          categories: monthExpenses.reduce((cats, e) => {
            cats[e.category || "Other"] = (cats[e.category] || 0) + e.amount;
            return cats;
          }, {}),
        };

        const prompt = `
As a financial analyst, review this user's spending data for the past month and provide insightful observations and suggestions.
Focus on spending patterns, category breakdowns, and actionable advice for better financial management.
Use a friendly, encouraging tone. Format your response in HTML for an email.

User spending data:
${JSON.stringify(expenseData, null, 2)}

Provide your analysis in these sections:
1. Monthly Overview
2. Top Spending Categories
3. Unusual Spending Patterns (if any)
4. Saving Opportunities
5. Recommendations for Next Month
        `.trim();

        let insightsHtml = "";
        console.log("Gemini API Key:", process.env.GEMINI_API_KEY);
        try {
          // ✅ Correct Gemini API call
          const result = await model.generateContent(prompt);
          insightsHtml = result.response.text(); // <- new SDK method
          if (!insightsHtml) throw new Error("Empty response from Gemini");
          console.log("Gemini API Key:", process.env.GEMINI_API_KEY);
        } catch (err) {
          console.log("Gemini API Key:", process.env.GEMINI_API_KEY);
          console.warn("⚠️ Gemini generation failed, using mock data:", err.message);
          insightsHtml = "<p>[Mocked Monthly Insights for testing]</p>";
        }

        const fullHtml = `
          <h1>Your Monthly Financial Insights</h1>
          <p>Hi ${user.name},</p>
          <p>Here's your personalized spending analysis for the past month:</p>
          ${insightsHtml}
        `;

        console.log(fullHtml);
      } else {
        console.log("No expenses found for this user this month.");
      }

      rl.close();
      process.exit(0);
    } catch (err) {
      console.error("❌ Error during test:", err);
      rl.close();
      process.exit(1);
    }
  });
});
