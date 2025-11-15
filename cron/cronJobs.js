const { sendInsightsEmail } = require('./sendInsights');
const { sendRemindersEmail } = require('./sendReminders');

module.exports = {
  sendInsightsEmail,
  sendRemindersEmail
};