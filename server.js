require("dotenv").config();

const crypto = require("node:crypto");
const express = require("express");
const { Pool } = require("pg");
const path = require("node:path");

const app = express();
const port = Number(process.env.PORT || 3001);
const sessionCookie = "task_manager_session";
const sessionSecret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const sessionLifetimeMs = 7 * 24 * 60 * 60 * 1000;

const database = new Pool(
  process.env.DATABASE_URL
    ? { connectionString: process.env.DATABASE_URL, max: 5 }
    : {
        host: process.env.PGHOST || "127.0.0.1",
        port: Number(process.env.PGPORT || 5432),
        user: process.env.PGUSER || "postgres",
        password: process.env.PGPASSWORD || "",
        database: process.env.PGDATABASE || "task_manager",
        max: 5,
      },
);

app.disable("x-powered-by");
app.use(express.json({ limit: "20kb" }));
app.use(express.static(path.join(__dirname, "public")));

let initialization;

function ensureDatabase() {
  if (!initialization) {
    initialization = (async () => {
      await database.query(`
        CREATE TABLE IF NOT EXISTS app_users (
          id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          display_name VARCHAR(80) NOT NULL,
          email VARCHAR(254) NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);

      await database.query(`
        CREATE TABLE IF NOT EXISTS tasks (
          id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
          title VARCHAR(120) NOT NULL,
          description VARCHAR(1000) NOT NULL DEFAULT '',
          status VARCHAR(20) NOT NULL DEFAULT 'todo'
            CHECK (status IN ('todo', 'in_progress', 'done')),
          priority VARCHAR(10) NOT NULL DEFAULT 'medium'
            CHECK (priority IN ('low', 'medium', 'high')),
          due_date DATE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);

      await database.query(
        "CREATE INDEX IF NOT EXISTS tasks_user_updated_idx ON tasks (user_id, updated_at DESC)",
      );

      // Upgrade existing installations safely.
      await database.query(`
        ALTER TABLE tasks
        ADD COLUMN IF NOT EXISTS progress_percent INTEGER NOT NULL DEFAULT 0
        CHECK (progress_percent BETWEEN 0 AND 100)
      `);

      await database.query(`
        CREATE TABLE IF NOT EXISTS subtasks (
          id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          task_id BIGINT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
          user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
          title VARCHAR(160) NOT NULL,
          is_completed BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);

      await database.query(
        "CREATE INDEX IF NOT EXISTS subtasks_task_idx ON subtasks (task_id, created_at)",
      );

      await database.query(`
        CREATE TABLE IF NOT EXISTS notifications (
          id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
          task_id BIGINT REFERENCES tasks(id) ON DELETE CASCADE,
          notification_type VARCHAR(30) NOT NULL,
          title VARCHAR(160) NOT NULL,
          message VARCHAR(500) NOT NULL,
          is_read BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (task_id, notification_type)
        )
      `);

      await database.query(
        "CREATE INDEX IF NOT EXISTS notifications_user_created_idx ON notifications (user_id, created_at DESC)",
      );
    })().catch((error) => {
      initialization = undefined;
      throw error;
    });
  }

  return initialization;
}

function encode(value) {
  return Buffer.from(value).toString("base64url");
}

function createSession(userId) {
  const payload = encode(JSON.stringify({
    sub: String(userId),
    exp: Date.now() + sessionLifetimeMs,
  }));

  const signature = crypto
    .createHmac("sha256", sessionSecret)
    .update(payload)
    .digest("base64url");

  return `${payload}.${signature}`;
}

function readSession(token) {
  if (!token || typeof token !== "string") return null;

  const [payload, signature, extra] = token.split(".");

  if (!payload || !signature || extra) return null;

  const expected = crypto
    .createHmac("sha256", sessionSecret)
    .update(payload)
    .digest();

  let actual;

  try {
    actual = Buffer.from(signature, "base64url");
  } catch {
    return null;
  }

  if (
    actual.length !== expected.length ||
    !crypto.timingSafeEqual(actual, expected)
  ) {
    return null;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    );

    if (
      !decoded.sub ||
      !Number.isFinite(decoded.exp) ||
      decoded.exp <= Date.now()
    ) {
      return null;
    }

    return decoded.sub;
  } catch {
    return null;
  }
}

function getCookie(request, name) {
  const cookieHeader = request.headers.cookie || "";

  const item = cookieHeader
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));

  return item ? decodeURIComponent(item.slice(name.length + 1)) : "";
}

function setSessionCookie(response, userId) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";

  response.setHeader(
    "Set-Cookie",
    `${sessionCookie}=${encodeURIComponent(createSession(userId))}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${Math.floor(sessionLifetimeMs / 1000)}${secure}`,
  );
}

function clearSessionCookie(response) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";

  response.setHeader(
    "Set-Cookie",
    `${sessionCookie}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`,
  );
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");

  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  const [algorithm, salt, hashHex] = String(stored).split("$");

  if (algorithm !== "scrypt" || !salt || !hashHex) return false;

  const expected = Buffer.from(hashHex, "hex");
  const actual = crypto.scryptSync(password, salt, expected.length);

  return (
    actual.length === expected.length &&
    crypto.timingSafeEqual(actual, expected)
  );
}

function validateEmail(email) {
  return (
    typeof email === "string" &&
    email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  );
}

function validDate(value) {
  if (value === null || value === "") return true;

  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    return false;
  }

  const parsed = new Date(`${value}T00:00:00Z`);

  return (
    !Number.isNaN(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function requireUser(request, response, next) {
  const userId = readSession(getCookie(request, sessionCookie));

  if (!userId) {
    return response.status(401).json({
      message: "Please sign in to continue.",
    });
  }

  request.userId = userId;
  return next();
}

app.get("/api/health", async (_request, response) => {
  try {
    await ensureDatabase();
    await database.query("SELECT 1");

    response.json({
      status: "ok",
      database: "connected",
    });
  } catch (error) {
    console.error("Health check failed:", error.message);

    response.status(503).json({
      status: "error",
      database: "unavailable",
    });
  }
});

app.post("/api/auth/register", async (request, response) => {
  const name =
    typeof request.body?.name === "string"
      ? request.body.name.trim()
      : "";

  const email =
    typeof request.body?.email === "string"
      ? request.body.email.trim().toLowerCase()
      : "";

  const password = request.body?.password;

  if (
    !name ||
    name.length > 80 ||
    !validateEmail(email) ||
    typeof password !== "string" ||
    password.length < 8 ||
    password.length > 128
  ) {
    return response.status(400).json({
      message: "Enter your name, a valid email, and a password of at least 8 characters.",
    });
  }

  try {
    await ensureDatabase();

    const passwordHash = hashPassword(password);

    const { rows } = await database.query(
      `INSERT INTO app_users (display_name, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, display_name, email`,
      [name, email, passwordHash],
    );

    setSessionCookie(response, rows[0].id);

    return response.status(201).json({
      user: {
        id: rows[0].id,
        name: rows[0].display_name,
        email: rows[0].email,
      },
    });
  } catch (error) {
    if (error.code === "23505") {
      return response.status(409).json({
        message: "An account with that email already exists.",
      });
    }

    console.error("Registration failed:", error.message);

    return response.status(500).json({
      message: "Could not create your account right now.",
    });
  }
});

app.post("/api/auth/login", async (request, response) => {
  const email =
    typeof request.body?.email === "string"
      ? request.body.email.trim().toLowerCase()
      : "";

  const password = request.body?.password;

  if (
    !validateEmail(email) ||
    typeof password !== "string" ||
    password.length > 128
  ) {
    return response.status(400).json({
      message: "Enter your email and password.",
    });
  }

  try {
    await ensureDatabase();

    const { rows } = await database.query(
      "SELECT id, display_name, email, password_hash FROM app_users WHERE email = $1",
      [email],
    );

    const user = rows[0];

    if (!user || !verifyPassword(password, user.password_hash)) {
      return response.status(401).json({
        message: "Email or password is incorrect.",
      });
    }

    setSessionCookie(response, user.id);

    return response.json({
      user: {
        id: user.id,
        name: user.display_name,
        email: user.email,
      },
    });
  } catch (error) {
    console.error("Login failed:", error.message);

    return response.status(500).json({
      message: "Could not sign in right now.",
    });
  }
});

app.post("/api/auth/logout", (_request, response) => {
  clearSessionCookie(response);

  response.json({
    message: "Signed out.",
  });
});

app.get("/api/auth/me", requireUser, async (request, response) => {
  try {
    await ensureDatabase();

    const { rows } = await database.query(
      "SELECT id, display_name, email FROM app_users WHERE id = $1",
      [request.userId],
    );

    if (!rows[0]) {
      clearSessionCookie(response);

      return response.status(401).json({
        message: "Please sign in again.",
      });
    }

    return response.json({
      user: {
        id: rows[0].id,
        name: rows[0].display_name,
        email: rows[0].email,
      },
    });
  } catch (error) {
    console.error("Could not load account:", error.message);

    return response.status(500).json({
      message: "Could not load your account.",
    });
  }
});
app.get("/api/tasks", requireUser, async (request, response) => {
  try {
    await ensureDatabase();

    const status = ["todo", "in_progress", "done"].includes(
      request.query.status,
    )
      ? request.query.status
      : null;

    const { rows } = await database.query(
      `SELECT id, title, description, status, priority,
              to_char(due_date, 'YYYY-MM-DD') AS due_date,
              progress_percent, created_at, updated_at,
              (SELECT COUNT(*)::int
               FROM subtasks s
               WHERE s.task_id = tasks.id) AS subtask_count,
              (SELECT COUNT(*)::int
               FROM subtasks s
               WHERE s.task_id = tasks.id
               AND s.is_completed) AS completed_subtask_count
       FROM tasks
       WHERE user_id = $1
       AND ($2::text IS NULL OR status = $2)
       ORDER BY
         CASE status
           WHEN 'todo' THEN 1
           WHEN 'in_progress' THEN 2
           ELSE 3
         END,
         due_date NULLS LAST,
         updated_at DESC
       LIMIT 200`,
      [request.userId, status],
    );

    return response.json({
      tasks: rows,
    });
  } catch (error) {
    console.error("Could not load tasks:", error.message);

    return response.status(500).json({
      message: "Could not load tasks right now.",
    });
  }
});

app.post("/api/tasks", requireUser, async (request, response) => {
  const {
    title,
    description = "",
    status = "todo",
    priority = "medium",
    due_date: dueDate = null,
  } = request.body || {};

  if (
    typeof title !== "string" ||
    !title.trim() ||
    title.trim().length > 120 ||
    typeof description !== "string" ||
    description.length > 1000 ||
    !["todo", "in_progress", "done"].includes(status) ||
    !["low", "medium", "high"].includes(priority) ||
    !validDate(dueDate)
  ) {
    return response.status(400).json({
      message: "Check the task title, description, status, priority, and due date.",
    });
  }

  try {
    await ensureDatabase();

    const { rows } = await database.query(
      `INSERT INTO tasks
       (user_id, title, description, status, priority, due_date)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, title, description, status, priority,
       to_char(due_date, 'YYYY-MM-DD') AS due_date,
       created_at, updated_at`,
      [
        request.userId,
        title.trim(),
        description.trim(),
        status,
        priority,
        dueDate || null,
      ],
    );

    return response.status(201).json({
      task: rows[0],
    });
  } catch (error) {
    console.error("Could not create task:", error.message);

    return response.status(500).json({
      message: "Could not save that task.",
    });
  }
});

app.patch("/api/tasks/:id", requireUser, async (request, response) => {
  const allowed = {
    title: {
      column: "title",
      check: (value) =>
        typeof value === "string" &&
        Boolean(value.trim()) &&
        value.trim().length <= 120,
      clean: (value) => value.trim(),
    },

    description: {
      column: "description",
      check: (value) =>
        typeof value === "string" && value.length <= 1000,
      clean: (value) => value.trim(),
    },

    status: {
      column: "status",
      check: (value) =>
        ["todo", "in_progress", "done"].includes(value),
      clean: (value) => value,
    },

    priority: {
      column: "priority",
      check: (value) =>
        ["low", "medium", "high"].includes(value),
      clean: (value) => value,
    },

    due_date: {
      column: "due_date",
      check: validDate,
      clean: (value) => value || null,
    },

    progress_percent: {
      column: "progress_percent",
      check: (value) =>
        Number.isInteger(value) && value >= 0 && value <= 100,
      clean: (value) => value,
    },
  };

  const entries = Object.entries(request.body || {}).filter(
    ([key]) => Object.hasOwn(allowed, key),
  );

  if (
    !/^\d+$/.test(request.params.id) ||
    entries.length === 0 ||
    entries.some(([key, value]) => !allowed[key].check(value))
  ) {
    return response.status(400).json({
      message: "No valid task changes were provided.",
    });
  }

  const markingDone = entries.some(
    ([key, value]) => key === "status" && value === "done",
  );

  const client = await database.connect();
  let transactionStarted = false;

  try {
    await ensureDatabase();
    await client.query("BEGIN");
    transactionStarted = true;

    const existingTask = await client.query(
      `SELECT id
       FROM tasks
       WHERE id = $1 AND user_id = $2
       FOR UPDATE`,
      [request.params.id, request.userId],
    );

    if (!existingTask.rows[0]) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return response.status(404).json({
        message: "Task not found.",
      });
    }

    if (markingDone) {
      await client.query(
        `UPDATE subtasks
         SET is_completed = TRUE,
             updated_at = NOW()
         WHERE task_id = $1
         AND user_id = $2
         AND is_completed = FALSE`,
        [request.params.id, request.userId],
      );
    }

    const values = entries.map(([key, value]) =>
      allowed[key].clean(value),
    );

    values.push(request.params.id, request.userId);

    const assignments = entries.flatMap(([key], index) => {
      if (markingDone && key === "progress_percent") {
        return [];
      }

      return [`${allowed[key].column} = $${index + 1}`];
    });

    if (markingDone) {
      assignments.push("progress_percent = 100");
    }

    assignments.push("updated_at = NOW()");

    const { rows } = await client.query(
      `UPDATE tasks
       SET ${assignments.join(", ")}
       WHERE id = $${values.length - 1}
       AND user_id = $${values.length}
       RETURNING id, title, description, status, priority,
       progress_percent,
       to_char(due_date, 'YYYY-MM-DD') AS due_date,
       created_at, updated_at`,
      values,
    );

    await client.query("COMMIT");
    transactionStarted = false;

    return response.json({
      task: rows[0],
    });
  } catch (error) {
    if (transactionStarted) {
      await client.query("ROLLBACK");
    }

    console.error("Could not update task:", error.message);

    return response.status(500).json({
      message: "Could not update that task.",
    });
  } finally {
    client.release();
  }
});
app.delete("/api/tasks/:id", requireUser, async (request, response) => {
  if (!/^\d+$/.test(request.params.id)) {
    return response.status(400).json({
      message: "Invalid task ID.",
    });
  }

  try {
    await ensureDatabase();

    const result = await database.query(
      "DELETE FROM tasks WHERE id = $1 AND user_id = $2",
      [request.params.id, request.userId],
    );

    if (result.rowCount === 0) {
      return response.status(404).json({
        message: "Task not found.",
      });
    }

    return response.status(204).end();
  } catch (error) {
    console.error("Could not delete task:", error.message);

    return response.status(500).json({
      message: "Could not delete that task.",
    });
  }
});
// Subtasks: progress is derived from completed subtasks
// whenever a task has subtasks.

app.get("/api/tasks/:id/subtasks", requireUser, async (request, response) => {
  if (!/^\d+$/.test(request.params.id)) {
    return response.status(400).json({
      message: "Invalid task ID.",
    });
  }

  try {
    await ensureDatabase();

    const owner = await database.query(
      "SELECT id FROM tasks WHERE id = $1 AND user_id = $2",
      [request.params.id, request.userId],
    );

    if (!owner.rows[0]) {
      return response.status(404).json({
        message: "Task not found.",
      });
    }

    const { rows } = await database.query(
      `SELECT id, task_id, title, is_completed, created_at, updated_at
       FROM subtasks
       WHERE task_id = $1 AND user_id = $2
       ORDER BY created_at, id`,
      [request.params.id, request.userId],
    );

    return response.json({
      subtasks: rows,
    });
  } catch (error) {
    console.error("Could not load subtasks:", error.message);

    return response.status(500).json({
      message: "Could not load subtasks.",
    });
  }
});

app.post("/api/tasks/:id/subtasks", requireUser, async (request, response) => {
  const title =
    typeof request.body?.title === "string"
      ? request.body.title.trim()
      : "";

  if (
    !/^\d+$/.test(request.params.id) ||
    !title ||
    title.length > 160
  ) {
    return response.status(400).json({
      message: "Enter a valid subtask title.",
    });
  }

  const client = await database.connect();

  try {
    await ensureDatabase();
    await client.query("BEGIN");

    const task = await client.query(
      `SELECT id, status
       FROM tasks
       WHERE id = $1 AND user_id = $2
       FOR UPDATE`,
      [request.params.id, request.userId],
    );

    if (!task.rows[0]) {
      await client.query("ROLLBACK");

      return response.status(404).json({
        message: "Task not found.",
      });
    }

    const inserted = await client.query(
      `INSERT INTO subtasks (task_id, user_id, title)
       VALUES ($1, $2, $3)
       RETURNING id, task_id, title, is_completed, created_at, updated_at`,
      [request.params.id, request.userId, title],
    );

    const counts = await client.query(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE is_completed)::int AS completed
       FROM subtasks
       WHERE task_id = $1`,
      [request.params.id],
    );

    const total = counts.rows[0].total;
    const completed = counts.rows[0].completed;

    const progress = total
      ? Math.round((completed / total) * 100)
      : 0;

    const nextStatus = total === 0
      ? "todo"
      : progress === 100
        ? "done"
        : progress > 0
          ? "in_progress"
          : "todo";

    await client.query(
      `UPDATE tasks
       SET progress_percent = $1,
           status = $2,
           updated_at = NOW()
       WHERE id = $3 AND user_id = $4`,
      [progress, nextStatus, request.params.id, request.userId],
    );

    await client.query("COMMIT");

    return response.status(201).json({
      subtask: inserted.rows[0],
      progress_percent: progress,
    });
  } catch (error) {
    await client.query("ROLLBACK");

    console.error("Could not create subtask:", error.message);

    return response.status(500).json({
      message: "Could not create subtask.",
    });
  } finally {
    client.release();
  }
});

app.patch("/api/subtasks/:id", requireUser, async (request, response) => {
  const { title, is_completed: isCompleted } = request.body || {};

  const changes = [];
  const values = [];

  if (title !== undefined) {
    if (
      typeof title !== "string" ||
      !title.trim() ||
      title.trim().length > 160
    ) {
      return response.status(400).json({
        message: "Enter a valid subtask title.",
      });
    }

    values.push(title.trim());
    changes.push(`title = $${values.length}`);
  }

  if (isCompleted !== undefined) {
    if (typeof isCompleted !== "boolean") {
      return response.status(400).json({
        message: "is_completed must be true or false.",
      });
    }

    values.push(isCompleted);
    changes.push(`is_completed = $${values.length}`);
  }

  if (!/^\d+$/.test(request.params.id) || !changes.length) {
    return response.status(400).json({
      message: "No valid subtask changes were provided.",
    });
  }

  const client = await database.connect();

  try {
    await ensureDatabase();
    await client.query("BEGIN");

    values.push(request.params.id, request.userId);

    const updated = await client.query(
      `UPDATE subtasks
       SET ${changes.join(", ")}, updated_at = NOW()
       WHERE id = $${values.length - 1}
       AND user_id = $${values.length}
       RETURNING id, task_id, title, is_completed, created_at, updated_at`,
      values,
    );

    if (!updated.rows[0]) {
      await client.query("ROLLBACK");

      return response.status(404).json({
        message: "Subtask not found.",
      });
    }

    const taskId = updated.rows[0].task_id;

    const counts = await client.query(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE is_completed)::int AS completed
       FROM subtasks
       WHERE task_id = $1`,
      [taskId],
    );

    const task = await client.query(
      "SELECT status FROM tasks WHERE id = $1 AND user_id = $2",
      [taskId, request.userId],
    );

    const total = counts.rows[0].total;
    const completed = counts.rows[0].completed;

    const progress = total
      ? Math.round((completed / total) * 100)
      : 0;

    const nextStatus = total === 0
      ? "todo"
      : progress === 100
        ? "done"
        : progress > 0
          ? "in_progress"
          : "todo";

    await client.query(
      `UPDATE tasks
       SET progress_percent = $1,
           status = $2,
           updated_at = NOW()
       WHERE id = $3 AND user_id = $4`,
      [progress, nextStatus, taskId, request.userId],
    );

    await client.query("COMMIT");

    return response.json({
      subtask: updated.rows[0],
      progress_percent: progress,
    });
  } catch (error) {
    await client.query("ROLLBACK");

    console.error("Could not update subtask:", error.message);

    return response.status(500).json({
      message: "Could not update subtask.",
    });
  } finally {
    client.release();
  }
});

app.delete("/api/subtasks/:id", requireUser, async (request, response) => {
  if (!/^\d+$/.test(request.params.id)) {
    return response.status(400).json({
      message: "Invalid subtask ID.",
    });
  }

  const client = await database.connect();

  try {
    await ensureDatabase();
    await client.query("BEGIN");

    const removed = await client.query(
      `DELETE FROM subtasks
       WHERE id = $1 AND user_id = $2
       RETURNING task_id`,
      [request.params.id, request.userId],
    );

    if (!removed.rows[0]) {
      await client.query("ROLLBACK");

      return response.status(404).json({
        message: "Subtask not found.",
      });
    }

    const taskId = removed.rows[0].task_id;

    const counts = await client.query(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE is_completed)::int AS completed
       FROM subtasks
       WHERE task_id = $1`,
      [taskId],
    );

    const total = counts.rows[0].total;
    const completed = counts.rows[0].completed;

    const progress = total
      ? Math.round((completed / total) * 100)
      : 0;

    const task = await client.query(
      "SELECT status FROM tasks WHERE id = $1 AND user_id = $2",
      [taskId, request.userId],
    );

    const nextStatus = total === 0
      ? "todo"
      : progress === 100
        ? "done"
        : progress > 0
          ? "in_progress"
          : "todo";

    await client.query(
      `UPDATE tasks
       SET progress_percent = $1,
           status = $2,
           updated_at = NOW()
       WHERE id = $3 AND user_id = $4`,
      [progress, nextStatus, taskId, request.userId],
    );

    await client.query("COMMIT");

    return response.json({
      message: "Subtask deleted.",
      progress_percent: progress,
    });
  } catch (error) {
    await client.query("ROLLBACK");

    console.error("Could not delete subtask:", error.message);

    return response.status(500).json({
      message: "Could not delete subtask.",
    });
  } finally {
    client.release();
  }
});

// Generate each due-date reminder once, then return
// the signed-in user's notification history.

app.get("/api/notifications", requireUser, async (request, response) => {
  try {
    await ensureDatabase();

    await database.query(
      `
      INSERT INTO notifications
        (user_id, task_id, notification_type, title, message)

      SELECT
        t.user_id,
        t.id,

        CASE
          WHEN t.due_date = CURRENT_DATE THEN 'due_today'
          WHEN t.due_date = CURRENT_DATE + 1 THEN 'due_tomorrow'
          WHEN t.due_date = CURRENT_DATE + 3 THEN 'due_soon'
          ELSE 'overdue'
        END,

        CASE
          WHEN t.due_date = CURRENT_DATE THEN 'Task due today'
          WHEN t.due_date = CURRENT_DATE + 1 THEN 'Task due tomorrow'
          WHEN t.due_date = CURRENT_DATE + 3 THEN 'Upcoming task deadline'
          ELSE 'Task overdue'
        END,

        CASE
          WHEN t.due_date < CURRENT_DATE
            THEN 'The task "' || t.title || '" is overdue.'
          ELSE
            'The task "' || t.title || '" has an upcoming deadline.'
        END

      FROM tasks t

      WHERE
        t.user_id = $1
        AND t.status <> 'done'
        AND t.due_date IS NOT NULL
        AND (
          t.due_date = CURRENT_DATE
          OR t.due_date = CURRENT_DATE + 1
          OR t.due_date = CURRENT_DATE + 3
          OR t.due_date < CURRENT_DATE
        )

      ON CONFLICT (task_id, notification_type) DO NOTHING
      `,
      [request.userId],
    );

    const { rows } = await database.query(
      `SELECT
         id, task_id, notification_type,
         title, message, is_read, created_at
       FROM notifications
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 100`,
      [request.userId],
    );

    return response.json({
      notifications: rows,
    });
  } catch (error) {
    console.error("Could not load notifications:", error.message);

    return response.status(500).json({
      message: "Could not load notifications.",
    });
  }
});

app.patch("/api/notifications/:id/read", requireUser, async (request, response) => {
  if (!/^\d+$/.test(request.params.id)) {
    return response.status(400).json({
      message: "Invalid notification ID.",
    });
  }

  try {
    await ensureDatabase();

    const { rows } = await database.query(
      `UPDATE notifications
       SET is_read = TRUE
       WHERE id = $1 AND user_id = $2
       RETURNING id, is_read`,
      [request.params.id, request.userId],
    );

    if (!rows[0]) {
      return response.status(404).json({
        message: "Notification not found.",
      });
    }

    return response.json({
      notification: rows[0],
    });
  } catch (error) {
    console.error("Could not update notification:", error.message);

    return response.status(500).json({
      message: "Could not update notification.",
    });
  }
});

app.use("/api", (_request, response) =>
  response.status(404).json({
    message: "API endpoint not found.",
  }),
);

if (require.main === module) {
  app.listen(port, () => {
    console.log(`Task Manager is running at http://localhost:${port}`);
  });
}

module.exports = app;


