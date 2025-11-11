require("dotenv").config();

const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const bodyParser = require("body-parser");
const cookieParser = require("cookie-parser");
const session = require("express-session");
const passport = require("./config/passport");

// Import routes
const candidateRoutes = require("./routes/candidates");
const candidateImportRoutes = require("./routes/candidateImport");
const jobRoutes = require("./routes/jobs");
const applicationRoutes = require("./routes/applications");
const resumeRoutes = require("./routes/resume");
const recommendationRoutes = require("./routes/recommendations");
const dashboardRoutes = require("./routes/dashboard");
const reportRoutes = require("./routes/reports");
const emailRoutes = require("./routes/email");
const authRoutes = require("./routes/auth");
const adminRoutes = require("./routes/admin");
const n8nWebhookRoutes = require("./routes/n8nWebhooks");

// Import middleware
const errorHandler = require("./middleware/errorHandler");
const logger = require("./middleware/logger");

const app = express();
const PORT = process.env.PORT || 5000;

// Security middleware
app.use(helmet());

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // limit each IP to 100 requests per windowMs
  message: "Too many requests from this IP, please try again later.",
});
app.use("/api/", limiter);

// CORS configuration
const allowedOrigins = [
  process.env.CLIENT_URL,
  "http://localhost:3000",
  "http://localhost:4000",
  "https://ai-ats-client.vercel.app",
].filter(Boolean);

app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
  })
);

// Cookie parser (must be before session)
app.use(cookieParser());

// Session configuration for Passport
app.use(
  session({
    secret: process.env.SESSION_SECRET || "your-super-secret-session-key",
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: process.env.NODE_ENV === "production",
      sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
      maxAge: 24 * 60 * 60 * 1000, // 24 hours
    },
  })
);

// Passport middleware
app.use(passport.initialize());
app.use(passport.session());

// Body parsing middleware
app.use(bodyParser.json({ limit: "10mb" }));
app.use(bodyParser.urlencoded({ extended: true, limit: "10mb" }));
app.use(express.json());

// Logging middleware
app.use(logger);

// Serve uploaded files
app.use("/uploads", express.static("uploads"));

// Ensure uploads directory exists
const fs = require("fs");
const path = require("path");
const uploadsDir = path.join(__dirname, "uploads");
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Database connection
const connectDB = async () => {
  try {
    const mongoURI =
      process.env.MONGODB_URI || "mongodb://localhost:27017/ai-ats";

    const options = {};

    // Add additional options for production (MongoDB Atlas)
    if (process.env.NODE_ENV === "production") {
      options.maxPoolSize = 10; // Maintain up to 10 socket connections
      options.serverSelectionTimeoutMS = 5000; // Keep trying to send operations for 5 seconds
      options.socketTimeoutMS = 45000; // Close sockets after 45 seconds of inactivity
    }

    // Configure Mongoose settings for production
    if (process.env.NODE_ENV === "production") {
      mongoose.set("bufferCommands", false);
    }

    await mongoose.connect(mongoURI, options);
    console.log("MongoDB connected successfully");
    console.log(`Database: ${mongoose.connection.name}`);
  } catch (error) {
    console.error("MongoDB connection error:", error);
    process.exit(1);
  }
};

// Connect to database
connectDB();

// Initialize Agenda service after database connection
let agendaService;
mongoose.connection.once("open", async () => {
  try {
    // Initialize Agenda service
    agendaService = require("./services/agendaService");
    console.log("Agenda service initialized");
  } catch (error) {
    console.error("Error initializing Agenda service:", error);
  }
});

// Health check endpoint
app.get("/api/health", async (req, res) => {
  const healthStatus = {
    status: "OK",
    message: "AI-ATS Server is running",
    timestamp: new Date().toISOString(),
    services: {
      database:
        mongoose.connection.readyState === 1 ? "connected" : "disconnected",
      agenda: agendaService ? "running" : "not initialized",
    },
  };

  // Check AI service health if available
  try {
    const aiService = require("./services/aiService");
    const aiHealthy = await aiService.healthCheck();
    healthStatus.services.ai = aiHealthy ? "healthy" : "unhealthy";
  } catch (error) {
    healthStatus.services.ai = "error";
  }

  res.status(200).json(healthStatus);
});

// API routes
app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/candidates", candidateRoutes);
app.use("/api/candidates/import", candidateImportRoutes);
app.use("/api/jobs", jobRoutes);
app.use("/api/applications", applicationRoutes);
app.use("/api/resume", resumeRoutes);
app.use("/api/recommendations", recommendationRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/reports", reportRoutes);
app.use("/api/email", emailRoutes);
app.use("/api/n8n/webhook", n8nWebhookRoutes);

// 404 handler
app.use("*", (req, res) => {
  res.status(404).json({
    success: false,
    message: "API endpoint not found",
  });
});

// Global error handler
app.use(errorHandler);

// Graceful shutdown
const gracefulShutdown = async () => {
  console.log("Shutting down gracefully...");

  try {
    // Stop Agenda service
    if (agendaService) {
      await agendaService.stop();
      console.log("Agenda service stopped.");
    }

    // Close MongoDB connection
    await mongoose.connection.close();
    console.log("MongoDB connection closed.");

    process.exit(0);
  } catch (error) {
    console.error("Error during graceful shutdown:", error);
    process.exit(1);
  }
};

process.on("SIGTERM", gracefulShutdown);
process.on("SIGINT", gracefulShutdown);

app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || "development"}`);
});
