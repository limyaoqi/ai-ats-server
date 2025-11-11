const XLSX = require("xlsx");

const data = [
  ["Name", "Email", "Phone", "Position", "Location", "Experience", "Skills"],
  [
    "John Doe",
    "john.doe@email.com",
    "+1-555-0123",
    "Software Engineer",
    "New York",
    "5 years",
    "JavaScript, React, Node.js",
  ],
  [
    "Jane Smith",
    "jane.smith@email.com",
    "+1-555-0124",
    "Product Manager",
    "San Francisco",
    "7 years",
    "Product Strategy, Agile, Analytics",
  ],
  [
    "Bob Johnson",
    "bob.johnson@email.com",
    "+1-555-0125",
    "Data Scientist",
    "Austin",
    "3 years",
    "Python, Machine Learning, SQL",
  ],
  [
    "Alice Brown",
    "alice.brown@email.com",
    "+1-555-0126",
    "UX Designer",
    "Seattle",
    "4 years",
    "Figma, User Research, Prototyping",
  ],
  [
    "Charlie Wilson",
    "charlie.wilson@email.com",
    "+1-555-0127",
    "DevOps Engineer",
    "Denver",
    "6 years",
    "AWS, Docker, Kubernetes",
  ],
];

const ws = XLSX.utils.aoa_to_sheet(data);
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, ws, "Candidates");
XLSX.writeFile(wb, "sample_candidates.xlsx");

console.log("Sample XLSX file created: sample_candidates.xlsx");
