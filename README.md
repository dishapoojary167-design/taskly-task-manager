# Taskly – Task Management Application

## Overview
Taskly is a responsive task management application developed for Thiranex Internship Task 2. It helps users organise tasks, monitor progress and manage deadlines.

## Features
- User registration and login
- Create, view, edit and delete tasks
- Task status and priority management
- Due-date tracking
- Dynamic checklist items for each task
- Automatic progress calculation from checklist completion
- Mark tasks as completed and reopen them
- Task History
- Due-date notifications
- Light and dark themes
- PostgreSQL database integration

## Technologies Used
- HTML5
- CSS3
- JavaScript
- Node.js
- Express.js
- PostgreSQL

## Project Structure
- `public/` – Frontend files
- `public/index.html` – Application structure
- `public/styles.css` – Styling
- `public/app.js` – Frontend functionality
- `server.js` – Backend server
- `schema.sql` – Database schema
- `.env.example` – Environment configuration template
- `package.json` – Project dependencies
- `package-lock.json` – Dependency lock file

## Setup Instructions

1. Install Node.js, npm and PostgreSQL.
2. Open the project folder in PowerShell.
3. Install dependencies:

   `npm ci`

4. Create a PostgreSQL database named `task_manager`.
5. Copy `.env.example` and rename the copy to `.env`.
6. Update the database credentials and session secret in `.env`.
7. Start the application:

   `npm start`

8. Open `http://localhost:3001` in your browser.

The application automatically creates the required database tables when the server starts.

## Database Tables
- `app_users`
- `tasks`
- `subtasks`
- `notifications`

## Security
- Passwords are stored as hashes.
- Environment variables are used for sensitive configuration.
- The `.env` file is excluded from version control.

## Project Objective
The objective of Taskly is to provide a simple and organised platform for managing daily tasks, tracking completion and improving productivity.

---
Developed as part of the Thiranex Internship Project.
