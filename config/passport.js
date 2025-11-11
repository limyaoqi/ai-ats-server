const passport = require("passport");
const JwtStrategy = require("passport-jwt").Strategy;
const ExtractJwt = require("passport-jwt").ExtractJwt;
const GoogleStrategy = require("passport-google-oauth20").Strategy;
const User = require("../models/User");

// JWT Strategy
const jwtOptions = {
  jwtFromRequest: ExtractJwt.fromExtractors([
    ExtractJwt.fromAuthHeaderAsBearerToken(),
    ExtractJwt.fromBodyField("token"),
    ExtractJwt.fromUrlQueryParameter("token"),
    // Extract from cookies
    (req) => {
      let token = null;
      if (req && req.cookies) {
        token = req.cookies["auth-token"];
      }
      return token;
    },
  ]),
  secretOrKey: process.env.JWT_SECRET || "your-super-secret-jwt-key",
  algorithms: ["HS256"],
};

passport.use(
  new JwtStrategy(jwtOptions, async (payload, done) => {
    try {
      const user = await User.findById(payload.userId).select("-password");
      if (user && user.isActive) {
        return done(null, user);
      }
      return done(null, false);
    } catch (error) {
      return done(error, false);
    }
  })
);

// Google OAuth Strategy (only if credentials are provided)
const googleClientId = process.env.GOOGLE_CLIENT_ID?.replace(/['"]/g, "");
const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET?.replace(
  /['"]/g,
  ""
);

if (googleClientId && googleClientSecret) {
  console.log("✅ Google OAuth strategy registered successfully");
  passport.use(
    new GoogleStrategy(
      {
        clientID: googleClientId,
        clientSecret: googleClientSecret,
        callbackURL:
          process.env.NODE_ENV === "production"
            ? "https://ai-ats-server.onrender.com/api/auth/google/callback"
            : "http://localhost:5000/api/auth/google/callback",
        scope: ["profile", "email"],
      },
      async (accessToken, refreshToken, profile, done) => {
        try {
          // Check if user already exists with this Google ID
          let user = await User.findByGoogleId(profile.id);

          if (user) {
            // Update last login
            user.lastLogin = new Date();
            await user.save();
            return done(null, user);
          }

          // Check if user exists with the same email
          user = await User.findByEmail(profile.emails[0].value);

          if (user) {
            // Link Google account to existing user
            user.googleId = profile.id;
            user.isEmailVerified = true;
            user.lastLogin = new Date();
            if (profile.photos && profile.photos[0]) {
              user.profilePicture = profile.photos[0].value;
            }
            await user.save();
            return done(null, user);
          }

          // Create new user
          const newUser = new User({
            googleId: profile.id,
            email: profile.emails[0].value,
            firstName: profile.name.givenName || "",
            lastName: profile.name.familyName || "",
            profilePicture:
              profile.photos && profile.photos[0]
                ? profile.photos[0].value
                : "",
            isEmailVerified: true,
            lastLogin: new Date(),
          });

          await newUser.save();
          return done(null, newUser);
        } catch (error) {
          console.error("Google OAuth error:", error);
          return done(error, null);
        }
      }
    )
  );
} else {
  console.log(
    "Google OAuth not configured - GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET not found"
  );
}

// Serialize user for session
passport.serializeUser((user, done) => {
  done(null, user._id);
});

// Deserialize user from session
passport.deserializeUser(async (id, done) => {
  try {
    const user = await User.findById(id).select("-password");
    done(null, user);
  } catch (error) {
    done(error, null);
  }
});

module.exports = passport;
