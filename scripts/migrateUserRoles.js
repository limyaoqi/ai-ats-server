require("dotenv").config();
const mongoose = require("mongoose");
const User = require("../models/User");

const migrateUserRoles = async () => {
  try {
    // Connect to database
    const mongoURI =
      process.env.MONGODB_URI || "mongodb://localhost:27017/ai-ats";
    await mongoose.connect(mongoURI);
    console.log("Connected to MongoDB");

    // Find all users
    const users = await User.find({});
    console.log(`Found ${users.length} users to migrate`);

    let migratedCount = 0;
    let adminCount = 0;

    for (const user of users) {
      let newRole = "user"; // Default role

      // Convert old roles to new system
      if (user.role === "admin") {
        newRole = "admin";
        adminCount++;
      } else {
        // All other roles (recruiter, hr, manager) become "user"
        newRole = "user";
      }

      // Update user role
      await User.findByIdAndUpdate(user._id, {
        role: newRole,
        // Clear createdBy for admin users, set for regular users
        ...(newRole === "admin" ? { $unset: { createdBy: 1 } } : {}),
      });

      migratedCount++;
      console.log(`Migrated user ${user.email}: ${user.role} -> ${newRole}`);
    }

    console.log(`\nMigration completed:`);
    console.log(`- Total users migrated: ${migratedCount}`);
    console.log(`- Admin users: ${adminCount}`);
    console.log(`- Regular users: ${migratedCount - adminCount}`);

    // If no admin users exist, create a default admin
    if (adminCount === 0) {
      console.log("\nNo admin users found. Creating default admin...");

      const defaultAdmin = new User({
        email: "admin@company.com",
        password: "admin123", // Change this!
        firstName: "System",
        lastName: "Administrator",
        role: "admin",
        isActive: true,
      });

      await defaultAdmin.save();
      console.log("Default admin created: admin@company.com / admin123");
      console.log("⚠️  IMPORTANT: Please change the default admin password!");
    }

    await mongoose.connection.close();
    console.log("\nDatabase connection closed");
  } catch (error) {
    console.error("Migration failed:", error);
    process.exit(1);
  }
};

// Run migration
migrateUserRoles();
