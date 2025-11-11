const jwt = require("jsonwebtoken");
const User = require("../models/User");

// Authentication middleware
const authenticateToken = async (req, res, next) => {
  try {
    let token = null;

    // Extract token from different sources
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      token = authHeader.substring(7);
    } else if (req.cookies && req.cookies["auth-token"]) {
      token = req.cookies["auth-token"];
    } else if (req.body.token) {
      token = req.body.token;
    } else if (req.query.token) {
      token = req.query.token;
    }

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Access denied. No token provided.",
      });
    }

    // Verify token
    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET || "your-super-secret-jwt-key"
    );

    // Find user and attach to request
    const user = await User.findById(decoded.userId).select("-password");
    if (!user || !user.isActive) {
      return res.status(401).json({
        success: false,
        message: "Invalid token or user not found.",
      });
    }

    req.user = user;
    next();
  } catch (error) {
    if (error.name === "JsonWebTokenError") {
      return res.status(401).json({
        success: false,
        message: "Invalid token.",
      });
    } else if (error.name === "TokenExpiredError") {
      return res.status(401).json({
        success: false,
        message: "Token expired.",
      });
    }

    console.error("Auth middleware error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error during authentication.",
    });
  }
};

// Optional authentication middleware (doesn't fail if no token)
const optionalAuth = async (req, res, next) => {
  try {
    let token = null;

    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      token = authHeader.substring(7);
    } else if (req.cookies && req.cookies["auth-token"]) {
      token = req.cookies["auth-token"];
    }

    if (token) {
      try {
        const decoded = jwt.verify(
          token,
          process.env.JWT_SECRET || "your-super-secret-jwt-key"
        );
        const user = await User.findById(decoded.userId).select("-password");
        if (user && user.isActive) {
          req.user = user;
        }
      } catch (error) {
        // Token invalid, but we continue without user
        console.log("Optional auth - invalid token:", error.message);
      }
    }

    next();
  } catch (error) {
    console.error("Optional auth middleware error:", error);
    next();
  }
};

// Role-based authorization middleware
const authorizeRoles = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: "Access denied. Insufficient permissions.",
      });
    }

    next();
  };
};

// Admin only middleware
const requireAdmin = authorizeRoles("admin");

// Manager or Admin middleware
const requireManagerOrAdmin = authorizeRoles("manager", "admin");

// User or Admin middleware (for general authenticated routes)
const requireUser = authorizeRoles("user", "admin");

module.exports = {
  authenticateToken,
  optionalAuth,
  authorizeRoles,
  requireAdmin,
  requireManagerOrAdmin,
  requireUser,
};
