// ==========================================
// TASKLY - MAIN APPLICATION
// ==========================================

// AUTHENTICATION ELEMENTS
const authView = document.querySelector("#auth-view");
const appView = document.querySelector("#app-view");
// THEME MANAGEMENT
const themeSelect = document.querySelector("#theme-select");

function applyTheme(theme) {
  const selectedTheme = theme === "system"
    ? (window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light")
    : theme;

  document.documentElement.setAttribute("data-theme", selectedTheme);
}

function initializeTheme() {
  const savedTheme = localStorage.getItem("taskly-theme") || "system";

  themeSelect.value = savedTheme;
  applyTheme(savedTheme);

  themeSelect.addEventListener("change", () => {
    const selectedTheme = themeSelect.value;

    localStorage.setItem("taskly-theme", selectedTheme);
    applyTheme(selectedTheme);
  });

  const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");

  systemTheme.addEventListener("change", () => {
    if (themeSelect.value === "system") {
      applyTheme("system");
    }
  });
}

// APPLY THEME BEFORE THE APPLICATION LOADS
initializeTheme();
const authForm = document.querySelector("#auth-form");
const authTitle = document.querySelector("#auth-title");
const authDescription = document.querySelector("#auth-description");
const authError = document.querySelector("#auth-error");
const authSubmit = document.querySelector("#auth-submit");
const nameField = document.querySelector("#name-field");

// TASK ELEMENTS
const taskForm = document.querySelector("#task-form");
const taskDialog = document.querySelector("#task-dialog");
const taskList = document.querySelector("#task-list");
const emptyState = document.querySelector("#empty-state");
const appMessage = document.querySelector("#app-message");

// PROGRESS ELEMENTS
const overallProgressPercent = document.querySelector("#overall-progress-percent");
const overallProgressBar = document.querySelector("#overall-progress-bar");
const overallProgressCaption = document.querySelector("#overall-progress-caption");

// NOTIFICATION ELEMENTS
const notificationToggle = document.querySelector("#notification-toggle");
const notificationPanel = document.querySelector("#notification-panel");
const notificationClose = document.querySelector("#notification-close");
const notificationCount = document.querySelector("#notification-count");
const notificationList = document.querySelector("#notification-list");
const notificationPermission = document.querySelector("#notification-permission");

// APPLICATION STATE
let authMode = "login";
let currentUser = null;
let tasks = [];
let notifications = [];
let activeFilter = "all";
let searchText = "";
let notificationTimer = null;


// ==========================================
// API REQUEST FUNCTION
// ==========================================

async function apiRequest(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    credentials: "same-origin",
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });

  if (response.status === 204) return null;

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.message || "Something went wrong. Please try again.");
  }

  return data;
}


// ==========================================
// GENERAL HELPERS
// ==========================================

function setMessage(element, message = "") {
  if (element) element.textContent = message;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function readableStatus(status) {
  return {
    todo: "To do",
    in_progress: "In progress",
    done: "Completed",

  }[status] || "To do";
}

function readableDate(dateString) {
  if (!dateString) return "";

  const date = new Date(`${dateString}T12:00:00`);

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function getTaskProgress(task) {
  const subtasks = Array.isArray(task.subtasks)
    ? task.subtasks
    : [];

  if (subtasks.length > 0) {
    return Math.round(
      (subtasks.filter(item => item.is_completed).length /
        subtasks.length) * 100
    );
  }

  if (task.status === "done") return 100;

  return Math.max(
    0,
    Math.min(100, Number(task.progress_percent) || 0)
  );
}


// ==========================================
// AUTHENTICATION
// ==========================================

function setAuthMode(mode) {
  authMode = mode;

  const registering = mode === "register";

  document.querySelectorAll("[data-auth-mode]").forEach((button) => {
    button.classList.toggle(
      "is-active",
      button.dataset.authMode === mode
    );
  });

  nameField.hidden = !registering;
  nameField.querySelector("input").required = registering;

  authTitle.textContent = registering
    ? "Create your account"
    : "Welcome back";

  authDescription.textContent = registering
    ? "A few details, then your task list is ready."
    : "Sign in to see what you need to get done.";

  authSubmit.textContent = registering
    ? "Create account"
    : "Sign in";

  authForm.elements.password.autocomplete = registering
    ? "new-password"
    : "current-password";

  setMessage(authError);
}


function showSignedInView(user) {
  currentUser = user;

  authView.hidden = true;
  appView.hidden = false;

  document.querySelector("#user-name").textContent = user.name;
  document.querySelector("#user-email").textContent = user.email;

  document.querySelector("#user-avatar").textContent =
    user.name.trim().charAt(0).toUpperCase() || "U";

  const hour = new Date().getHours();

  const greeting =
    hour < 12
      ? "Good morning"
      : hour < 18
        ? "Good afternoon"
        : "Good evening";

  document.querySelector("#greeting").textContent =
    `${greeting}, ${user.name.split(" ")[0]}`;

  loadTasks();
  loadNotifications();

  // Refresh notifications periodically while the app is open.
  clearInterval(notificationTimer);

  notificationTimer = setInterval(() => {
    if (currentUser) loadNotifications(true);
  }, 60000);
}


function showSignedOutView() {
  currentUser = null;
  tasks = [];
  notifications = [];

  clearInterval(notificationTimer);

  appView.hidden = true;
  authView.hidden = false;

  authForm.reset();

  setAuthMode("login");
}


// ==========================================
// TASK PROGRESS
// ==========================================

function updateOverallProgress() {
  const total = tasks.length;

  const average = total
    ? Math.round(
        tasks.reduce(
          (sum, task) => sum + getTaskProgress(task),
          0
        ) / total
      )
    : 0;

  if (overallProgressPercent) {
    overallProgressPercent.textContent = `${average}%`;
  }

  if (overallProgressBar) {
    overallProgressBar.style.width = `${average}%`;
  }

  if (overallProgressCaption) {
    overallProgressCaption.textContent =
      `${tasks.filter(task => task.status === "done").length} of ${total} tasks completed`;
  }
}


// ==========================================
// LOAD SUBTASKS
// ==========================================

async function loadSubtasks(task) {
  try {
    const data = await apiRequest(
      `/api/tasks/${task.id}/subtasks`
    );

    task.subtasks = Array.isArray(data.subtasks)
      ? data.subtasks
      : [];

  } catch (error) {
    console.error(
      `Could not load subtasks for task ${task.id}:`,
      error
    );

    task.subtasks = [];
  }
}


// ==========================================
// RENDER SUBTASKS
// ==========================================

function renderSubtasks(task) {
  const subtasks = task.subtasks || [];

  const completed = subtasks.filter(
    subtask => subtask.is_completed
  ).length;

  const total = subtasks.length;

  return `
    <div class="subtask-section">

      <div class="subtask-heading">
        <span>Checklist tasks</span>
        <span class="subtask-count">
          ${completed} of ${total} checklist tasks completed
        </span>
      </div>

      <div class="subtask-list">

        ${subtasks.map(subtask => `
          <div class="subtask-item ${
            subtask.is_completed ? "is-completed" : ""
          }">

            <input
              type="checkbox"
              data-subtask-action="toggle"
              data-id="${subtask.id}"
              ${subtask.is_completed ? "checked" : ""}
              aria-label="Complete checklist task"
            >

            <span>${escapeHtml(subtask.title)}</span>

            <button
              class="subtask-edit"
              type="button"
              data-subtask-action="edit"
              data-id="${subtask.id}"
              aria-label="Edit checklist task"
            >
              Edit
            </button>

            <button
              class="subtask-delete"
              type="button"
              data-subtask-action="delete"
              data-id="${subtask.id}"
              aria-label="Delete checklist task"
            >
              Delete
            </button>

          </div>
        `).join("")}

      </div>

      <form
        class="subtask-add-form"
        data-task-id="${task.id}"
      >

        <input
          type="text"
          name="subtask-title"
          placeholder="Add a checklist task..."
          required
          maxlength="200"
        >

        <button type="submit">Add task</button>

      </form>

    </div>
  `;
}


// ==========================================
// RENDER TASK PROGRESS
// ==========================================

function renderTaskProgress(task) {
  const subtasks = task.subtasks || [];

  const hasSubtasks = subtasks.length > 0;

  const progress = hasSubtasks
    ? Math.round(
        (subtasks.filter(item => item.is_completed).length /
          subtasks.length) * 100
      )
    : getTaskProgress(task);

  return `
    <div class="task-progress-section">

      <div class="task-progress-heading">
        <strong>Task progress</strong>
        <span>${progress}%</span>
      </div>

      <div
        class="task-progress-track"
        role="progressbar"
        aria-valuenow="${progress}"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <div
          class="task-progress-fill"
          style="width: ${progress}%"
        ></div>
      </div>

      ${
        hasSubtasks
          ? `<small>Progress automatically updates as you complete checklist tasks.</small>`
          : `
            <div class="progress-controls">

              <input
                class="progress-input"
                type="number"
                min="0"
                max="100"
                value="${progress}"
                data-progress-input="${task.id}"
                ${task.status === "done" ? "disabled" : ""}
                aria-label="Task progress percentage"
              >

              <span>%</span>

              <button
                class="progress-update-button"
                type="button"
                data-task-action="progress"
                data-id="${task.id}"
                ${task.status === "done" ? "disabled" : ""}
              >
                Update
              </button>

            </div>

            <small>Set your progress manually from 0 to 100%.</small>
          `
      }

    </div>
  `;
}


// ==========================================
// RENDER TASKS
// ==========================================

function renderTasks() {
  const query = searchText.trim().toLowerCase();

  const visibleTasks = tasks.filter(task => {
    const matchesFilter =
      activeFilter === "all" ||
      (activeFilter === "history"
        ? task.status === "done"
        : task.status === activeFilter);

    const matchesSearch =
      !query ||
      String(task.title || "").toLowerCase().includes(query) ||
      String(task.description || "").toLowerCase().includes(query);

    return matchesFilter && matchesSearch;
  });

  taskList.innerHTML = visibleTasks.map(task => {
    const title = escapeHtml(task.title);
    const description = escapeHtml(task.description);

    const status = escapeHtml(task.status);
    const priority = escapeHtml(task.priority);

    const dueDate = task.due_date
      ? escapeHtml(task.due_date)
      : "";

    const isDone = task.status === "done";

    const isOverdue =
      task.due_date &&
      task.due_date < new Date().toISOString().slice(0, 10) &&
      !isDone;

    return `
      <article class="task-card">

        <div class="task-card-main">

          <div class="task-card-top">

            <span class="status-pill
              ${status === "in_progress" ? "is-progress" : ""}
              ${isDone ? "is-done" : ""}">
              ${readableStatus(task.status)}
            </span>

            <span class="priority-pill
              ${priority === "high" ? "is-high" : ""}">
              ${priority.charAt(0).toUpperCase()}${priority.slice(1)}
              priority
            </span>

          </div>

          <h3 class="task-title ${isDone ? "is-done" : ""}">
            ${title}
          </h3>

          ${
            description
              ? `<p class="task-description">${description}</p>`
              : ""
          }

          ${
            dueDate
              ? `
                <span class="task-due ${isOverdue ? "is-overdue" : ""}">
                  ${isOverdue ? "Overdue · " : "Due · "}
                  ${readableDate(task.due_date)}
                </span>
              `
              : ""
          }

          ${renderTaskProgress(task)}

          ${renderSubtasks(task)}

        </div>

        <div class="task-actions">

          <button
            class="task-action"
            type="button"
            data-task-action="toggle"
            data-id="${task.id}"
          >
            ${isDone ? "Reopen" : "Mark done"}
          </button>

          <button
            class="task-action"
            type="button"
            data-task-action="edit"
            data-id="${task.id}"
          >
            Edit
          </button>

          <button
            class="task-action is-delete"
            type="button"
            data-task-action="delete"
            data-id="${task.id}"
          >
            Delete
          </button>

        </div>

      </article>
    `;
  }).join("");

  taskList.hidden = visibleTasks.length === 0;
  emptyState.hidden = visibleTasks.length !== 0;

  const heading = document.querySelector("#tasks-heading");

  heading.textContent = {
    all: "All tasks",
    todo: "To do",
    in_progress: "In progress",
    done: "Completed",
    history: "Task History",
  }[activeFilter];

  document.querySelector("#count-all").textContent = tasks.length;

  document.querySelector("#count-todo").textContent =
    tasks.filter(task => task.status === "todo").length;

  document.querySelector("#count-progress").textContent =
    tasks.filter(task => task.status === "in_progress").length;

  document.querySelector("#count-done").textContent =
    tasks.filter(task => task.status === "done").length;

  document.querySelector("#count-history").textContent =
    tasks.filter(task => task.status === "done").length;

  const completed = tasks.filter(
    task => task.status === "done"
  ).length;

  document.querySelector("#progress-text").textContent =
    `${completed} of ${tasks.length}`;

  updateOverallProgress();
}


// ==========================================
// LOAD TASKS
// ==========================================

async function loadTasks() {
  setMessage(appMessage, "Loading your tasks…");

  try {
    const data = await apiRequest("/api/tasks");

    tasks = Array.isArray(data.tasks)
      ? data.tasks
      : [];

    // Load subtasks for every task.
    await Promise.all(
      tasks.map(task => loadSubtasks(task))
    );

    setMessage(appMessage);
    renderTasks();

  } catch (error) {
    setMessage(appMessage, error.message);

    taskList.hidden = true;
    emptyState.hidden = true;
  }
}


// ==========================================
// TASK DIALOG
// ==========================================

function openTaskDialog(task = null) {
  taskForm.reset();

  setMessage(document.querySelector("#task-error"));

  taskForm.elements["task-id"].value = task?.id || "";
  taskForm.elements.title.value = task?.title || "";
  taskForm.elements.description.value = task?.description || "";
  taskForm.elements.status.value = task?.status || "todo";
  taskForm.elements.priority.value = task?.priority || "medium";
  taskForm.elements.due_date.value = task?.due_date || "";

  const editing = Boolean(task);

  document.querySelector("#dialog-title").textContent =
    editing ? "Edit task" : "Create a task";

  document.querySelector("#save-task-button").textContent =
    editing ? "Save changes" : "Save task";

  taskDialog.showModal();

  taskForm.elements.title.focus();
}


// ==========================================
// SAVE TASK
// ==========================================

taskForm.addEventListener("submit", async event => {
  event.preventDefault();

  const errorElement = document.querySelector("#task-error");

  setMessage(errorElement);

  const formData = new FormData(taskForm);

  const taskId = formData.get("task-id");

  const body = {
    title: formData.get("title"),
    description: formData.get("description"),
    status: formData.get("status"),
    priority: formData.get("priority"),
    due_date: formData.get("due_date") || null,
  };

  const saveButton = document.querySelector("#save-task-button");

  saveButton.disabled = true;

  try {
    const result = await apiRequest(
      taskId
        ? `/api/tasks/${taskId}`
        : "/api/tasks",
      {
        method: taskId ? "PATCH" : "POST",
        body: JSON.stringify(body),
      }
    );

    if (taskId) {
      tasks = tasks.map(task =>
        task.id === result.task.id
          ? { ...result.task, subtasks: task.subtasks || [] }
          : task
      );
    } else {
      tasks.unshift({
        ...result.task,
        subtasks: [],
      });
    }

    taskDialog.close();

    renderTasks();

    setMessage(
      appMessage,
      taskId ? "Task updated." : "Task created."
    );

  } catch (error) {
    setMessage(errorElement, error.message);

  } finally {
    saveButton.disabled = false;
  }
});


// ==========================================
// LOAD AND DISPLAY NOTIFICATIONS
// ==========================================

async function loadNotifications(silent = false) {
  if (!currentUser) return;

  try {
    const data = await apiRequest("/api/notifications");

    notifications = Array.isArray(data.notifications)
      ? data.notifications
      : [];

    renderNotifications();

    // Show browser notifications for unread reminders.
    if (silent) {
      showBrowserNotifications();
    }

  } catch (error) {
    console.error("Notification loading failed:", error);
  }
}


function renderNotifications() {
  const unread = notifications.filter(
    notification => !notification.is_read
  );

  if (notificationCount) {
    notificationCount.textContent = unread.length;
    notificationCount.hidden = unread.length === 0;
  }

  if (!notificationList) return;

  if (notifications.length === 0) {
    notificationList.innerHTML = `
      <p class="muted">You're all caught up. No notifications.</p>
    `;

    return;
  }

  notificationList.innerHTML = notifications.map(notification => `
    <div class="notification-item
      ${notification.is_read ? "" : "is-unread"}">

      <div>

        <strong>${escapeHtml(notification.title || "Task reminder")}</strong>

        <p>
          ${escapeHtml(notification.message || "")}
        </p>

      </div>

      ${
        notification.is_read
          ? ""
          : `
            <button
              class="notification-read-button"
              type="button"
              data-notification-read="${notification.id}"
            >
              Mark read
            </button>
          `
      }

    </div>
  `).join("");
}


// ==========================================
// BROWSER NOTIFICATIONS
// ==========================================

async function requestNotificationPermission() {
  if (!("Notification" in window)) {
    alert("Your browser does not support notifications.");
    return;
  }

  const permission = await Notification.requestPermission();

  if (permission === "granted") {
    alert("Browser notifications enabled!");
    showBrowserNotifications();
  } else {
    alert("Notification permission was not granted.");
  }

  updateNotificationPermissionButton();
}


function updateNotificationPermissionButton() {
  if (!notificationPermission) return;

  if (!("Notification" in window)) {
    notificationPermission.textContent = "Not supported";
    notificationPermission.disabled = true;
    return;
  }

  notificationPermission.textContent =
    Notification.permission === "granted"
      ? "Notifications enabled"
      : "Enable browser notifications";
}


function showBrowserNotifications() {
  if (
    !("Notification" in window) ||
    Notification.permission !== "granted"
  ) {
    return;
  }

  const unread = notifications.filter(
    notification => !notification.is_read
  );

  unread.forEach(notification => {
    const key = `taskly-notification-${notification.id}`;

    if (sessionStorage.getItem(key)) return;

    new Notification(
      notification.title || "Taskly reminder",
      {
        body: notification.message || "You have a task reminder.",
        icon: "/favicon.ico",
      }
    );

    sessionStorage.setItem(key, "shown");
  });
}


// ==========================================
// NOTIFICATION EVENT LISTENERS
// ==========================================

if (notificationToggle) {
  notificationToggle.addEventListener("click", async () => {
    notificationPanel.hidden = !notificationPanel.hidden;

    if (!notificationPanel.hidden) {
      await loadNotifications();
    }
  });
}

if (notificationClose) {
  notificationClose.addEventListener("click", () => {
    notificationPanel.hidden = true;
  });
}

if (notificationPermission) {
  notificationPermission.addEventListener(
    "click",
    requestNotificationPermission
  );
}

if (notificationList) {
  notificationList.addEventListener("click", async event => {
    const button = event.target.closest(
      "[data-notification-read]"
    );

    if (!button) return;

    const notificationId = button.dataset.notificationRead;

    button.disabled = true;

    try {
      await apiRequest(
        `/api/notifications/${notificationId}/read`,
        { method: "PATCH" }
      );

      await loadNotifications();

    } catch (error) {
      alert(error.message);
      button.disabled = false;
    }
  });
}


// ==========================================
// TASK AND SUBTASK EVENT LISTENERS
// ==========================================

taskList.addEventListener("click", async event => {

  // Handle subtask editing.
  const editSubtask = event.target.closest(
    '[data-subtask-action="edit"]'
  );

  if (editSubtask) {
    const subtaskId = editSubtask.dataset.id;

    const item = editSubtask.closest(".subtask-item");
    const currentTitle = item.querySelector("span").textContent;

    const updatedTitle = window.prompt(
      "Edit checklist item:",
      currentTitle
    );

    if (updatedTitle === null) return;

    const title = updatedTitle.trim();

    if (!title) {
      alert("Checklist item cannot be empty.");
      return;
    }

    if (title.length > 160) {
      alert("Checklist item cannot exceed 160 characters.");
      return;
    }

    editSubtask.disabled = true;

    try {
      await apiRequest(
        `/api/subtasks/${subtaskId}`,
        {
          method: "PATCH",
          body: JSON.stringify({ title }),
        }
      );

      await loadTasks();

      setMessage(appMessage, "Checklist item updated.");

    } catch (error) {
      setMessage(appMessage, error.message);
      editSubtask.disabled = false;
    }

    return;
  }

  // Handle subtask deletion.
  const deleteSubtask = event.target.closest(
    '[data-subtask-action="delete"]'
  );

  if (deleteSubtask) {
    const subtaskId = deleteSubtask.dataset.id;

    deleteSubtask.disabled = true;

    try {
      await apiRequest(
        `/api/subtasks/${subtaskId}`,
        { method: "DELETE" }
      );

      await loadTasks();

    } catch (error) {
      setMessage(appMessage, error.message);
      deleteSubtask.disabled = false;
    }

    return;
  }


  // Handle manual progress updates.
  const progressButton = event.target.closest(
    '[data-task-action="progress"]'
  );

  if (progressButton) {
    const taskId = progressButton.dataset.id;

    const input = taskList.querySelector(
      `[data-progress-input="${taskId}"]`
    );

    const progress = Number(input.value);

    if (
      !Number.isInteger(progress) ||
      progress < 0 ||
      progress > 100
    ) {
      alert("Enter a whole number between 0 and 100.");
      return;
    }

    progressButton.disabled = true;

    try {
      const result = await apiRequest(
        `/api/tasks/${taskId}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            progress_percent: progress,
          }),
        }
      );

      tasks = tasks.map(task =>
        task.id === result.task.id
          ? { ...result.task, subtasks: task.subtasks || [] }
          : task
      );

      renderTasks();

      setMessage(appMessage, "Progress updated.");

    } catch (error) {
      setMessage(appMessage, error.message);
      progressButton.disabled = false;
    }

    return;
  }


  // Handle regular task actions.
  const button = event.target.closest("[data-task-action]");

  if (!button) return;

  const task = tasks.find(
    item => String(item.id) === button.dataset.id
  );

  if (!task) return;

  const action = button.dataset.taskAction;

  if (!["toggle", "edit", "delete"].includes(action)) {
    return;
  }

  button.disabled = true;

  setMessage(appMessage);

  try {

    if (action === "edit") {
      openTaskDialog(task);
      return;
    }


    if (action === "toggle") {
      const updated = await apiRequest(
        `/api/tasks/${task.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            status: task.status === "done"
              ? "todo"
              : "done",
          }),
        }
      );

      await loadTasks();

      return;
    }


    if (action === "delete") {
      const confirmed = window.confirm(
        `Delete "${task.title}"?`
      );

      if (!confirmed) return;

      await apiRequest(
        `/api/tasks/${task.id}`,
        { method: "DELETE" }
      );

      tasks = tasks.filter(
        item => item.id !== task.id
      );

      renderTasks();

      setMessage(appMessage, "Task deleted.");
    }

  } catch (error) {
    setMessage(appMessage, error.message);

  } finally {
    button.disabled = false;
  }
});


// ==========================================
// SUBTASK CHECKBOXES
// ==========================================

taskList.addEventListener("change", async event => {
  const checkbox = event.target.closest(
    '[data-subtask-action="toggle"]'
  );

  if (!checkbox) return;

  const subtaskId = checkbox.dataset.id;

  checkbox.disabled = true;

  try {
    await apiRequest(
      `/api/subtasks/${subtaskId}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          is_completed: checkbox.checked,
        }),
      }
    );

    await loadTasks();

  } catch (error) {
    checkbox.checked = !checkbox.checked;

    setMessage(appMessage, error.message);

    checkbox.disabled = false;
  }
});


// ==========================================
// ADD SUBTASK
// ==========================================

taskList.addEventListener("submit", async event => {
  const form = event.target.closest(".subtask-add-form");

  if (!form) return;

  event.preventDefault();

  const taskId = form.dataset.taskId;

  const input = form.querySelector(
    '[name="subtask-title"]'
  );

  const title = input.value.trim();

  if (!title) return;

  const button = form.querySelector("button");

  button.disabled = true;

  try {
    await apiRequest(
      `/api/tasks/${taskId}/subtasks`,
      {
        method: "POST",
        body: JSON.stringify({ title }),
      }
    );

    await loadTasks();

  } catch (error) {
    setMessage(appMessage, error.message);
    button.disabled = false;
  }
});


// ==========================================
// AUTHENTICATION EVENT LISTENERS
// ==========================================

document.querySelectorAll("[data-auth-mode]").forEach(button => {
  button.addEventListener("click", () => {
    setAuthMode(button.dataset.authMode);
  });
});


authForm.addEventListener("submit", async event => {
  event.preventDefault();

  setMessage(authError);

  authSubmit.disabled = true;

  const formData = new FormData(authForm);

  const body = {
    email: formData.get("email"),
    password: formData.get("password"),
  };

  if (authMode === "register") {
    body.name = formData.get("name");
  }

  try {
    const data = await apiRequest(
      `/api/auth/${authMode}`,
      {
        method: "POST",
        body: JSON.stringify(body),
      }
    );

    showSignedInView(data.user);

  } catch (error) {
    setMessage(authError, error.message);

  } finally {
    authSubmit.disabled = false;
  }
});


// ==========================================
// FILTERS AND SEARCH
// ==========================================

document.querySelectorAll("[data-filter]").forEach(button => {
  button.addEventListener("click", () => {
    activeFilter = button.dataset.filter;

    document.querySelectorAll("[data-filter]").forEach(item => {
      item.classList.toggle("is-active", item === button);
    });

    renderTasks();
  });
});


document.querySelector("#task-search").addEventListener(
  "input",
  event => {
    searchText = event.target.value;
    renderTasks();
  }
);


// ==========================================
// OPEN AND CLOSE TASK DIALOG
// ==========================================

document.querySelector("#add-task-button").addEventListener(
  "click",
  () => openTaskDialog()
);

document.querySelector("[data-open-task]").addEventListener(
  "click",
  () => openTaskDialog()
);

document.querySelector("#close-dialog").addEventListener(
  "click",
  () => taskDialog.close()
);

document.querySelector("#cancel-dialog").addEventListener(
  "click",
  () => taskDialog.close()
);


// ==========================================
// LOGOUT
// ==========================================

document.querySelector("#logout-button").addEventListener(
  "click",
  async () => {
    try {
      await apiRequest(
        "/api/auth/logout",
        { method: "POST" }
      );

    } finally {
      showSignedOutView();
    }
  }
);


// ==========================================
// CHECK EXISTING LOGIN SESSION
// ==========================================

async function checkForExistingSession() {
  try {
    const data = await apiRequest("/api/auth/me");

    showSignedInView(data.user);

  } catch {
    showSignedOutView();
  }
}


// ==========================================
// INITIALIZE APPLICATION
// ==========================================

updateNotificationPermissionButton();

checkForExistingSession();







