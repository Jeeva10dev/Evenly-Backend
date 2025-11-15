import express from "express";
import mongoose from "mongoose";
import dotenv from "dotenv";
import cors from "cors";
import authRoutes from "./routes/auth.js";
import dashboardRoutes from "./routes/dashboard.js";
import contactsRoutes from "./routes/contacts.js";
import expensesRoutes from "./routes/expenses.js";
import groupsRoutes from "./routes/groups.js";
import settlementsRoutes from "./routes/settlements.js";
import usersRoutes from "./routes/users.js";
import passport from "passport";
import "./config/passport.js";


dotenv.config();
const app = express();

// Middleware
app.use(cors());
app.use(express.json());
app.use(passport.initialize());
app.use("/uploads/profilePics", express.static("uploads/profilePics"));

// Routes
app.use("/api/auth", authRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/contacts", contactsRoutes);
app.use("/api/expenses", expensesRoutes);
app.use("/api/groups", groupsRoutes);
app.use("/api/settlements", settlementsRoutes);
app.use("/api/users", usersRoutes);

// MongoDB
mongoose.connect(process.env.MONGO_URI, {
  useNewUrlParser: true,
  useUnifiedTopology: true
})
.then(() => console.log("MongoDB connected"))
.catch(err => console.log(err));

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
