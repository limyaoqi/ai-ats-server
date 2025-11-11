const mongoose = require("mongoose");

const matchingConfigSchema = new mongoose.Schema(
  {
    // Configuration name and description
    name: {
      type: String,
      required: true,
      default: "Default Matching Configuration",
    },
    description: {
      type: String,
      default: "Standard AI matching configuration",
    },

    // Matching weights (should sum to 100)
    weights: {
      skills: {
        type: Number,
        default: 35,
        min: 0,
        max: 100,
      },
      title: {
        type: Number,
        default: 25,
        min: 0,
        max: 100,
      },
      experience: {
        type: Number,
        default: 20,
        min: 0,
        max: 100,
      },
      education: {
        type: Number,
        default: 10,
        min: 0,
        max: 100,
      },
      location: {
        type: Number,
        default: 5,
        min: 0,
        max: 100,
      },
      salary: {
        type: Number,
        default: 5,
        min: 0,
        max: 100,
      },
    },

    // Matching thresholds
    thresholds: {
      minimumScore: {
        type: Number,
        default: 25,
        min: 0,
        max: 100,
      },
      excellentScore: {
        type: Number,
        default: 80,
        min: 0,
        max: 100,
      },
      goodScore: {
        type: Number,
        default: 60,
        min: 0,
        max: 100,
      },
      fairScore: {
        type: Number,
        default: 40,
        min: 0,
        max: 100,
      },
    },

    // Bonus factors configuration
    bonusFactors: {
      recentActivity: {
        enabled: {
          type: Boolean,
          default: true,
        },
        points: {
          type: Number,
          default: 2,
        },
        dayThreshold: {
          type: Number,
          default: 30,
        },
      },
      linkedinProfile: {
        enabled: {
          type: Boolean,
          default: true,
        },
        points: {
          type: Number,
          default: 1,
        },
      },
      portfolio: {
        enabled: {
          type: Boolean,
          default: true,
        },
        points: {
          type: Number,
          default: 2,
        },
      },
      immediateAvailability: {
        enabled: {
          type: Boolean,
          default: true,
        },
        points: {
          type: Number,
          default: 3,
        },
      },
      detailedSummary: {
        enabled: {
          type: Boolean,
          default: true,
        },
        points: {
          type: Number,
          default: 1,
        },
        minLength: {
          type: Number,
          default: 100,
        },
      },
    },

    // Selection strategy
    selectionStrategy: {
      maxCandidates: {
        type: Number,
        default: 100,
      },
      diversityEnabled: {
        type: Boolean,
        default: true,
      },
      scoreDistribution: {
        excellent: {
          type: Number,
          default: 0.4, // 40%
        },
        good: {
          type: Number,
          default: 0.35, // 35%
        },
        fair: {
          type: Number,
          default: 0.2, // 20%
        },
        minimal: {
          type: Number,
          default: 0.05, // 5%
        },
      },
    },

    // Skills matching configuration
    skillsConfig: {
      fuzzyMatching: {
        type: Boolean,
        default: true,
      },
      synonymMatching: {
        type: Boolean,
        default: true,
      },
      partialMatching: {
        type: Boolean,
        default: true,
      },
      bonusForExtraSkills: {
        type: Number,
        default: 0.2, // 20% bonus for having more skills than required
      },
    },

    // Experience matching configuration
    experienceConfig: {
      strictMatching: {
        type: Boolean,
        default: false,
      },
      overqualificationPenalty: {
        type: Number,
        default: 0.3, // 30% penalty for being significantly overqualified
      },
      underqualificationPenalty: {
        type: Number,
        default: 0.5, // 50% penalty for being underqualified
      },
    },

    // Active configuration flag
    isActive: {
      type: Boolean,
      default: false,
    },

    // Metadata
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
  },
  {
    timestamps: true,
  }
);

// Validation to ensure weights sum to 100
matchingConfigSchema.pre("save", function (next) {
  const totalWeight = Object.values(this.weights).reduce(
    (sum, weight) => sum + weight,
    0
  );

  if (Math.abs(totalWeight - 100) > 0.1) {
    // Allow small floating point differences
    const error = new Error(
      `Matching weights must sum to 100. Current sum: ${totalWeight}`
    );
    return next(error);
  }

  next();
});

// Static method to get active configuration
matchingConfigSchema.statics.getActiveConfig = async function () {
  let config = await this.findOne({ isActive: true });

  if (!config) {
    // Create default configuration if none exists
    config = new this({
      name: "Default Configuration",
      isActive: true,
    });
    await config.save();
  }

  return config;
};

// Method to activate this configuration
matchingConfigSchema.methods.activate = async function () {
  // Deactivate all other configurations
  await this.constructor.updateMany({}, { isActive: false });

  // Activate this one
  this.isActive = true;
  return this.save();
};

// Method to validate configuration
matchingConfigSchema.methods.validateConfig = function () {
  const errors = [];

  // Check weight sum
  const totalWeight = Object.values(this.weights).reduce(
    (sum, weight) => sum + weight,
    0
  );
  if (Math.abs(totalWeight - 100) > 0.1) {
    errors.push(`Weights must sum to 100, current sum: ${totalWeight}`);
  }

  // Check thresholds are in order
  if (this.thresholds.minimumScore >= this.thresholds.fairScore) {
    errors.push("Minimum score must be less than fair score");
  }
  if (this.thresholds.fairScore >= this.thresholds.goodScore) {
    errors.push("Fair score must be less than good score");
  }
  if (this.thresholds.goodScore >= this.thresholds.excellentScore) {
    errors.push("Good score must be less than excellent score");
  }

  // Check distribution sums to 1
  const distSum = Object.values(
    this.selectionStrategy.scoreDistribution
  ).reduce((sum, val) => sum + val, 0);
  if (Math.abs(distSum - 1) > 0.01) {
    errors.push(`Score distribution must sum to 1, current sum: ${distSum}`);
  }

  return errors;
};

module.exports = mongoose.model("MatchingConfig", matchingConfigSchema);
