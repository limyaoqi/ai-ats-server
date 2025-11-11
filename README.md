# AI-ATS Server

Node.js backend API for the AI-powered Applicant Tracking System.

## 🚀 Features

- **RESTful API** - Complete REST API for candidate and job management
- **AI Resume Parsing** - Google Gemini AI integration for intelligent resume extraction
- **Bulk Processing** - Handle multiple resume uploads simultaneously
- **File Management** - Secure file upload and storage with Multer
- **Database Integration** - MongoDB with Mongoose ODM
- **Authentication** - JWT-based authentication system
- **Email Integration** - SMTP support for automated communications
- **Security** - Helmet, CORS, rate limiting, and input validation

## 🛠 Tech Stack

- **Node.js** - JavaScript runtime environment
- **Express.js** - Web application framework
- **MongoDB** - NoSQL database with Mongoose ODM
- **Google Gemini AI** - AI-powered resume parsing and data extraction
- **Multer** - File upload handling (single and bulk)
- **JWT** - JSON Web Token authentication
- **Helmet** - Security middleware
- **CORS** - Cross-origin resource sharing
- **Express Rate Limit** - API rate limiting

## 📦 Project Structure

```
├── config/             # Configuration files
├── middleware/         # Custom middleware functions
├── models/            # MongoDB/Mongoose models
├── routes/            # API route definitions
├── services/          # Business logic and external services
├── uploads/           # File storage directory
├── index.js           # Application entry point
└── package.json       # Dependencies and scripts
```

## 🚀 Quick Start

### Prerequisites

- Node.js (v16 or higher)
- MongoDB (local installation or MongoDB Atlas)
- Google Gemini API key (for AI resume parsing)

### Installation

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Set up environment variables**

   ```bash
   # Copy example environment file
   cp .env.example .env

   # Edit .env with your configuration
   ```

3. **Configure environment variables**

   ```env
   # Essential settings
   MONGODB_URI=mongodb://localhost:27017/ai-ats
   PORT=5000
   CLIENT_URL=http://localhost:3000

   # AI Integration (Required for resume parsing)
   GEMINI_API_KEY=your-google-gemini-api-key

   # File Upload Configuration
   MAX_FILE_SIZE=10485760
   UPLOAD_PATH=./uploads

   # Optional settings
   NODE_ENV=development
   JWT_SECRET=your-secret-key
   SMTP_HOST=smtp.gmail.com
   SMTP_USER=your-email@gmail.com
   SMTP_PASS=your-password
   ```

4. **Start MongoDB**

   ```bash
   # If running locally
   mongod

   # Or use MongoDB Atlas connection string in .env
   ```

5. **Start the server**

   ```bash
   # Development mode with auto-restart
   npm run dev

   # Production mode
   npm start
   ```

   The server will start at `http://localhost:5000`

### Available Scripts

- `npm start` - Start production server
- `npm run dev` - Start development server with nodemon
- `npm test` - Run test suite (to be implemented)

## 📖 API Documentation

### Authentication

- `POST /api/auth/login` - User login
- `POST /api/auth/register` - User registration
- `POST /api/auth/logout` - User logout
- `GET /api/auth/profile` - Get user profile

### Candidates

- `GET /api/candidates` - List all candidates with filtering
- `POST /api/candidates` - Create new candidate
- `GET /api/candidates/:id` - Get candidate details
- `PUT /api/candidates/:id` - Update candidate
- `DELETE /api/candidates/:id` - Delete candidate
- `POST /api/candidates/:id/notes` - Add note to candidate

### Jobs

- `GET /api/jobs` - List all jobs with filtering
- `POST /api/jobs` - Create new job
- `GET /api/jobs/:id` - Get job details
- `PUT /api/jobs/:id` - Update job
- `DELETE /api/jobs/:id` - Delete job
- `GET /api/jobs/:id/candidates` - Get job applicants

### Resume Processing

- `POST /api/resume/upload` - Upload single resume file
- `POST /api/resume/parse` - Parse resume content with AI
- `POST /api/resume/bulk-upload` - Upload multiple resume files (up to 50)
- `POST /api/resume/resolve-duplicate` - Handle duplicate candidate resolution
- `GET /api/resume/versions/:candidateId` - Get all resume versions for candidate
- `PATCH /api/resume/versions/:candidateId/activate/:version` - Activate specific resume version
- `GET /api/resume/file/:filename` - Download resume file

### Dashboard

- `GET /api/dashboard/stats` - Get dashboard statistics
- `GET /api/dashboard/recent-candidates` - Get recent candidates
- `GET /api/dashboard/hiring-funnel` - Get hiring funnel data

## 🗄 Database Models

### Candidate Model

```javascript
{
  name: String,
  email: String (unique),
  phone: String,
  position: String,
  skills: [String],
  status: enum['active', 'hired', 'rejected', 'archived'],
  resumeFile: Object,
  resumeVersions: [{
    version: Number,
    filename: String,
    originalname: String,
    uploadDate: Date,
    parsedData: Object,
    isActive: Boolean
  }],
  currentVersion: Number,
  resumeParsedData: Object,
  timeline: [Object],
  notes: [Object],
  education: [Object],
  workHistory: [Object],
  createdAt: Date,
  updatedAt: Date
}
```

### Job Model

```javascript
{
  title: String,
  department: String,
  location: String,
  description: String,
  requirements: [String],
  status: enum['draft', 'active', 'paused', 'closed'],
  experienceLevel: enum['entry', 'mid', 'senior', 'executive'],
  salary: {
    min: Number,
    max: Number,
    currency: String
  },
  stats: {
    totalApplications: Number,
    activeApplications: Number,
    hiredCount: Number
  },
  createdAt: Date,
  updatedAt: Date
}
```

## 🤖 AI Integration

### Google Gemini AI Setup

1. **Get API Key**

   - Visit [Google AI Studio](https://makersuite.google.com/app/apikey)
   - Create a new API key
   - Add it to your `.env` file as `GEMINI_API_KEY`

2. **Resume Parsing Features**
   - Automatic text extraction from PDF, DOC, DOCX files
   - Intelligent data parsing (name, email, phone, skills, experience)
   - Structured data output for database storage
   - Error handling for unparseable files

### Supported File Formats

- **PDF** - Portable Document Format
- **DOC** - Microsoft Word 97-2003
- **DOCX** - Microsoft Word 2007+
- **TXT** - Plain text files

## 🔒 Security Features

- **Helmet** - Security headers
- **CORS** - Cross-origin resource sharing configuration
- **Rate Limiting** - API request rate limiting
- **Input Validation** - Express-validator for request validation
- **File Upload Security** - File type and size restrictions
- **JWT Authentication** - Secure token-based authentication
- **Environment Variables** - Sensitive data protection

## 📁 File Management

### Upload Configuration

- **Max file size**: 10MB (configurable)
- **Allowed types**: PDF, DOC, DOCX, TXT
- **Storage**: Local filesystem (upgradeable to cloud storage)
- **Bulk upload**: Up to 50 files simultaneously

### File Storage Structure

```
uploads/
├── resumes/           # Resume files
├── temp/             # Temporary processing files
└── .gitkeep          # Keep directory in git
```

## 🔧 Development

### Adding New Routes

1. Create route file in `routes/`
2. Add business logic in `services/`
3. Update models in `models/` if needed
4. Add middleware in `middleware/` if required

### Code Style Guidelines

- Use async/await for asynchronous operations
- Implement proper error handling with try-catch blocks
- Use middleware for common functionality
- Follow RESTful API conventions
- Add input validation for all endpoints

### Testing

```bash
# Run tests (to be implemented)
npm test

# Test API endpoints with curl
curl -X GET http://localhost:5000/api/candidates
curl -X POST http://localhost:5000/api/candidates -H "Content-Type: application/json" -d '{"name":"John Doe","email":"john@example.com"}'
```

## 🚀 Deployment

### Production Setup

1. **Set environment to production**

   ```bash
   export NODE_ENV=production
   ```

2. **Use process manager**

   ```bash
   # Install PM2
   npm install -g pm2

   # Start with PM2
   pm2 start index.js --name "ats-server"
   ```

3. **Configure reverse proxy** (Nginx example)
   ```nginx
   server {
       listen 80;
       server_name your-domain.com;

       location / {
           proxy_pass http://localhost:5000;
           proxy_http_version 1.1;
           proxy_set_header Upgrade $http_upgrade;
           proxy_set_header Connection 'upgrade';
           proxy_set_header Host $host;
           proxy_cache_bypass $http_upgrade;
       }
   }
   ```

## 🔮 Future Enhancements

- **Enhanced AI**: Advanced ML-powered candidate-job matching
- **Email Automation**: IMAP integration for automatic resume collection
- **Cloud Storage**: AWS S3/Azure Blob integration
- **Microservices**: Split into smaller, focused services
- **GraphQL**: Alternative API interface
- **Real-time Updates**: WebSocket integration
- **Advanced Analytics**: Machine learning insights
- **Multi-tenant**: Support for multiple organizations

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/AmazingFeature`)
3. Commit your changes (`git commit -m 'Add AmazingFeature'`)
4. Push to the branch (`git push origin feature/AmazingFeature`)
5. Open a Pull Request

## 📄 License

This project is licensed under the MIT License.
