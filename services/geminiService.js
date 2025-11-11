const { GoogleGenerativeAI } = require("@google/generative-ai");
const fs = require("fs");
const path = require("path");

class GeminiService {
  constructor() {
    this.genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    this.model = this.genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
  }

  /**
   * Normalize URL to ensure it has proper protocol and format
   * @param {string} url - The URL to normalize
   * @returns {string} Normalized URL or empty string if invalid
   */
  normalizeUrl(url) {
    if (!url || typeof url !== "string") return "";

    const trimmedUrl = url.trim();
    if (!trimmedUrl) return "";

    // If URL already has http/https protocol, return as is
    if (trimmedUrl.startsWith("http://") || trimmedUrl.startsWith("https://")) {
      return trimmedUrl;
    }

    // Handle LinkedIn URLs with www
    if (
      trimmedUrl.startsWith("www.linkedin.com") ||
      trimmedUrl.startsWith("linkedin.com")
    ) {
      return `https://${trimmedUrl}`;
    }

    // If URL starts with just the path part of LinkedIn (like /in/username or in/username), construct full URL
    if (trimmedUrl.startsWith("/in/") || trimmedUrl.startsWith("in/")) {
      const path = trimmedUrl.startsWith("/") ? trimmedUrl : `/${trimmedUrl}`;
      return `https://linkedin.com${path}`;
    }

    // For other domains, try to add https:// if it looks like a domain
    if (trimmedUrl.includes(".") && !trimmedUrl.includes(" ")) {
      return `https://${trimmedUrl}`;
    }

    // If it doesn't look like a URL, return empty string
    return "";
  }

  /**
   * Parse resume content and extract candidate information
   * @param {string} resumeText - The text content extracted from resume
   * @returns {Object} Parsed candidate information
   */
  async parseResume(resumeText) {
    try {
      const prompt = `
        You are an AI resume parser for an Applicant Tracking System. Analyze the following resume text and extract information in the exact JSON format specified below.

        Resume Text:
        "${resumeText}"

        Please extract the following information and return ONLY a valid JSON object with these exact fields:

        {
          "name": "Full name of the candidate",
          "email": "Email address",
          "phone": "Phone number",
          "location": "Current location/address",
          "position": "Most recent job title or desired position",
          "experience": "Experience level (choose from: '0-1 years', '1-3 years', '3-5 years', '5-10 years', '10+ years')",
          "skills": ["Array of technical skills and technologies"],
          "summary": "Brief professional summary (2-3 sentences)",
          "education": [
            {
              "degree": "Degree name",
              "institution": "School/University name",
              "year": "Graduation year",
              "field": "Field of study"
            }
          ],
          "workHistory": [
            {
              "title": "Job title",
              "company": "Company name",
              "duration": "Employment duration",
              "description": "Job description and achievements"
            }
          ],
          "linkedinUrl": "LinkedIn profile URL if found",
          "portfolioUrl": "Portfolio/website URL if found",
          "expectedSalary": "Expected salary if mentioned",
          "availability": "Availability or notice period if mentioned"
        }

        Rules:
        1. Return ONLY valid JSON, no additional text or formatting
        2. If information is not found, use empty string "" for strings and empty array [] for arrays
        3. For experience level, choose the most appropriate option from the given choices
        4. Extract all technical skills, programming languages, frameworks, and tools
        5. Keep descriptions concise but informative
        6. Ensure all field names match exactly as specified
      `;

      const result = await this.model.generateContent(prompt);
      const response = await result.response;
      const text = response.text();

      // Clean and parse the JSON response
      let cleanedText = text.trim();

      // Remove markdown code blocks if present
      cleanedText = cleanedText
        .replace(/```json\n?/g, "")
        .replace(/```\n?/g, "");

      // Remove any leading/trailing whitespace
      cleanedText = cleanedText.trim();

      try {
        const parsedData = JSON.parse(cleanedText);

        // Validate required fields
        const requiredFields = ["name", "email", "phone", "position"];
        const missingFields = requiredFields.filter(
          (field) => !parsedData[field] || parsedData[field].trim() === ""
        );

        if (missingFields.length > 0) {
          throw new Error(
            `Missing required fields: ${missingFields.join(", ")}`
          );
        }

        // Set default values for arrays if not present
        parsedData.skills = parsedData.skills || [];
        parsedData.education = parsedData.education || [];
        parsedData.workHistory = parsedData.workHistory || [];

        // Normalize URLs to ensure they have proper protocols and formats
        parsedData.linkedinUrl = this.normalizeUrl(parsedData.linkedinUrl);
        parsedData.portfolioUrl = this.normalizeUrl(parsedData.portfolioUrl);

        return {
          success: true,
          data: parsedData,
        };
      } catch (parseError) {
        console.error("JSON Parse Error:", parseError);
        console.error("Raw response:", text);

        return {
          success: false,
          error: "Failed to parse AI response",
          rawResponse: text,
        };
      }
    } catch (error) {
      console.error("Gemini API Error:", error);
      return {
        success: false,
        error: "Failed to analyze resume with AI",
        details: error.message,
      };
    }
  }

  /**
   * Extract text from uploaded file buffer
   * @param {Buffer} fileBuffer - The file buffer
   * @param {string} mimeType - The MIME type of the file
   * @returns {string} Extracted text content
   */
  async extractTextFromFile(fileBuffer, mimeType) {
    try {
      if (mimeType === "text/plain") {
        return fileBuffer.toString("utf-8");
      }

      // For PDF and DOC files, we'll need to use appropriate libraries
      // For now, we'll return a placeholder that indicates the file needs processing
      if (mimeType === "application/pdf") {
        // TODO: Implement PDF text extraction using pdf-parse or similar
        throw new Error(
          "PDF text extraction not yet implemented. Please use text files for now."
        );
      }

      if (mimeType.includes("word") || mimeType.includes("document")) {
        // TODO: Implement DOC/DOCX text extraction using mammoth or similar
        throw new Error(
          "Word document text extraction not yet implemented. Please use text files for now."
        );
      }

      throw new Error(`Unsupported file type: ${mimeType}`);
    } catch (error) {
      console.error("Text extraction error:", error);
      throw error;
    }
  }

  /**
   * Generate candidate insights and recommendations
   * @param {Object} candidateData - The candidate information
   * @param {string} jobDescription - Optional job description to match against
   * @returns {Object} Insights and recommendations
   */
  async generateInsights(candidateData, jobDescription = "") {
    try {
      const prompt = `
        Analyze this candidate profile and provide insights:

        Candidate: ${JSON.stringify(candidateData, null, 2)}
        ${jobDescription ? `Job Description: ${jobDescription}` : ""}

        Provide a JSON response with:
        {
          "strengths": ["List of candidate strengths"],
          "areasForImprovement": ["Areas that could be improved"],
          "matchScore": "Score from 1-100 if job description provided",
          "recommendations": ["Recommendations for next steps"],
          "tags": ["Relevant tags for categorization"]
        }
      `;

      const result = await this.model.generateContent(prompt);
      const response = await result.response;
      const text = response.text();

      const cleanedText = text
        .trim()
        .replace(/```json\n?/g, "")
        .replace(/```\n?/g, "");

      return {
        success: true,
        data: JSON.parse(cleanedText),
      };
    } catch (error) {
      console.error("Insights generation error:", error);
      return {
        success: false,
        error: "Failed to generate insights",
        details: error.message,
      };
    }
  }
}

module.exports = new GeminiService();
