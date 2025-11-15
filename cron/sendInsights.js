
const Expense = require("../models/Expense");
const { sendEmail } = require('./mailer');
const { GoogleGenerativeAI } = require("@google/generative-ai");
require("dotenv").config();

async function sendInsightsEmail(user) {
  console.log("[sendInsightsEmail] Called for user:", user?.email, user?._id);
  const genAIKey = process.env.GEMINI_API_KEY;
  console.log("[sendInsightsEmail] GEMINI_API_KEY:", genAIKey);
  const genAI = new GoogleGenerativeAI(genAIKey);
  const model = genAI.getGenerativeModel({ model: "gemini-2.0-flash" });
  const start = new Date();
  start.setDate(1);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setMonth(end.getMonth() + 1);
  console.log("[sendInsightsEmail] Date range:", start, end);
  let monthExpenses;
  try {
    monthExpenses = await Expense.find({
      paidByUserId: user._id,
      date: { $gte: start.getTime(), $lt: end.getTime() },
    });
    console.log("[sendInsightsEmail] monthExpenses count:", monthExpenses.length);
  } catch (err) {
    console.error("[sendInsightsEmail] Error fetching expenses:", err);
    throw err;
  }
  if (monthExpenses.length) {
    const expenseData = {
      expenses: monthExpenses,
      totalSpent: monthExpenses.reduce((sum, e) => sum + e.amount, 0),
      categories: monthExpenses.reduce((cats, e) => {
        cats[e.category || "Other"] = (cats[e.category] || 0) + e.amount;
        return cats;
      }, {}),
    };
    console.log("[sendInsightsEmail] expenseData:", expenseData);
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
    try {
      console.log("[sendInsightsEmail] Sending prompt to Gemini:", prompt);
      const result = await model.generateContent(prompt);
      insightsHtml = result.response.text();
      console.log("[sendInsightsEmail] Gemini response:", insightsHtml);
      if (!insightsHtml) throw new Error("Empty response from Gemini");
    } catch (err) {
      console.error("[sendInsightsEmail] Gemini error:", err);
      insightsHtml = "<p>[Mocked Monthly Insights for testing]</p>";
    }
    const fullHtml = `
      <h1>Your Monthly Financial Insights</h1>
      <p>Hi ${user.name},</p>
      <p>Here's your personalized spending analysis for the past month:</p>
      ${insightsHtml}
    `;
    try {
      console.log("[sendInsightsEmail] Email HTML sent:", fullHtml);
      await sendEmail(user.email, "Your Monthly Spending Insights", fullHtml);
      console.log("[sendInsightsEmail] Email sent to:", user.email);
      return true;
    } catch (err) {
      console.error("[sendInsightsEmail] Error sending email:", err);
      throw err;
    }
  }
  console.log("[sendInsightsEmail] No expenses found for user this month.");
  return false;
}

module.exports = { sendInsightsEmail };

module.exports = { sendInsightsEmail };
