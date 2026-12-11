const form = document.getElementById("task-form");
const taskInput = document.getElementById("task-input");
const taskList = document.getElementById("task-list");
const emptyState = document.getElementById("empty-state");
const taskCount = document.getElementById("task-count");
const testNudgeButton = document.getElementById("test-nudge");
const statusMessage = document.getElementById("status-message");
const activeTaskCard = document.getElementById("active-task-card");
const activeTaskText = document.getElementById("active-task-text");
const activeTaskStatus = document.getElementById("active-task-status");
const activeTaskDetail = document.getElementById("active-task-detail");
const activeCompleteButton = document.getElementById("active-complete");
const activeStopButton = document.getElementById("active-stop");
const activeDidntStartButton = document.getElementById("active-didnt-start");
const enabledInput = document.getElementById("nudges-enabled");
const prefsDetail = document.getElementById("prefs-detail");
const cancelEdit = document.getElementById("cancel-edit");
const addButton = document.getElementById("add-button");
let editingId = null;
let visibleSessionId = null;

let tasks = [];

async function loadTasks() {
  const result=await chrome.runtime.sendMessage({type:'GET_APP_STATE'});
  if (!result?.ok) { statusMessage.textContent=result?.error||'Could not load tasks.';return; }
  tasks=result.tasks||[];
  const prefs=normalizePrefs(result.nudgrPrefs);
  enabledInput.checked=prefs.enabled;
  prefsDetail.textContent=prefs.developerMode?'Developer mode':`${prefs.dailyNudges} opportunities/day`;
  if(editingId&&!tasks.some(t=>t.id===editingId))resetEditor();
  renderTasks();
  await renderActiveTask();
}

async function renderActiveTask() {
  const { latestSession } = await chrome.storage.local.get("latestSession");
  const valid = latestSession &&
    latestSession.activeUntil > Date.now() &&
    !latestSession.reportedOutcome &&
    tasks.some(t => t.id === latestSession.taskId && !t.completed);
  if (!valid) {
    visibleSessionId = null;
    activeTaskCard.hidden = true;
    return;
  }
  visibleSessionId = latestSession.sessionId;
  activeTaskCard.hidden = false;
  activeTaskText.textContent = latestSession.taskText;
  const minutes = latestSession.estimatedDurationMinutes || 30;
  const expired = latestSession.activeUntil <= Date.now();
  const reported = latestSession.reportedOutcome;
  activeCompleteButton.hidden = Boolean(reported);
  activeStopButton.hidden = Boolean(reported);
  activeDidntStartButton.hidden = Boolean(reported);
  if (reported === "finished") {
    activeTaskStatus.textContent = "Finished";
    activeTaskDetail.textContent = "You marked this task complete. This card stays until you start another task.";
  } else if (reported === "made_progress") {
    activeTaskStatus.textContent = "Stopped";
    activeTaskDetail.textContent = "You made progress on this task.";
  } else if (expired || latestSession.status === "expired") {
    activeTaskStatus.textContent = "Not reported";
    activeTaskDetail.textContent = "Your session ended. Did you finish? You can still report it here.";
  } else if (latestSession.status === "awaiting_response") {
    activeTaskStatus.textContent = "Check-in";
    activeTaskDetail.textContent = "Finished, made progress, or didn't start?";
  } else {
    activeTaskStatus.textContent = "Active";
    activeTaskDetail.textContent = `Check-in after 30 minutes; session ends after 60 minutes.`;
  }
}

function celebrateFrom(element) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const rect = element.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const colors = ["#54745c", "#c77f68", "#e0ba76", "#a7bea3", "#d9b4a5"];
  for (let i = 0; i < 22; i++) {
    const piece = document.createElement("span");
    piece.className = "confetti-piece";
    piece.style.left = `${x}px`;
    piece.style.top = `${y}px`;
    piece.style.background = colors[i % colors.length];
    const angle = (i / 22) * Math.PI * 2;
    const distance = 34 + Math.random() * 62;
    piece.style.setProperty("--dx", `${Math.cos(angle) * distance}px`);
    piece.style.setProperty("--dy", `${Math.sin(angle) * distance - 15}px`);
    piece.style.setProperty("--rot", `${Math.round(Math.random() * 600 - 300)}deg`);
    document.body.appendChild(piece);
    piece.addEventListener("animationend", () => piece.remove(), { once: true });
    setTimeout(() => piece.remove(), 1200);
  }
}

async function respondToActive(choice) {
  if (!visibleSessionId) return;
  activeCompleteButton.disabled = true;
  activeStopButton.disabled = true;
  activeDidntStartButton.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({
      type: "RESPOND_TO_SESSION", sessionId: visibleSessionId, choice
    });
    if (!result?.ok) throw new Error(result?.error || "Could not update task.");
    if (["finished","made_progress"].includes(choice)) celebrateFrom(activeCompleteButton);
    statusMessage.textContent = {finished:"Task finished.",made_progress:"Progress recorded — task stays on your list.",didnt_start:"No worries. Task stays on your list."}[choice];
    await loadTasks();
  } catch (error) {
    statusMessage.textContent = error.message;
    await renderActiveTask();
  } finally {
    activeCompleteButton.disabled = false;
    activeStopButton.disabled = false;
    activeDidntStartButton.disabled = false;
  }
}

activeCompleteButton.addEventListener("click", () => respondToActive("finished"));
activeStopButton.addEventListener("click", () => respondToActive("made_progress"));
activeDidntStartButton.addEventListener("click", () => respondToActive("didnt_start"));

function renderTasks() {
  taskList.innerHTML = "";

  const incompleteCount = tasks.filter(task => !task.completed).length;
  taskCount.textContent = tasks.length === 0 ? "" : `${incompleteCount} remaining`;
  emptyState.style.display = tasks.length === 0 ? "block" : "none";

  const sortedTasks = [...tasks].sort((a, b) => {
    if (a.completed !== b.completed) return a.completed - b.completed;
    if (a.priority !== b.priority) return b.priority - a.priority;
    return b.createdAt - a.createdAt;
  });

  for (const task of sortedTasks) {
    const item = document.createElement("li");
    item.className = `task ${task.completed ? "completed" : ""}`;

    const completeButton = document.createElement("button");
    completeButton.className = "complete-button";
    completeButton.title = task.completed ? "Mark as incomplete" : "Mark as complete";
    completeButton.addEventListener("click", () => toggleTask(task.id, completeButton));

    const text = document.createElement("span");
    text.className = "task-text";
    text.textContent = task.text;

    const priority = document.createElement("span");
    priority.className = "priority-badge";
    priority.textContent = task.priority;

    const deleteButton = document.createElement("button");
    deleteButton.className = "delete-button";
    deleteButton.textContent = "×";
    deleteButton.title = "Delete task";
    deleteButton.addEventListener("click", () => deleteTask(task.id));

    const editButton = document.createElement("button");
    editButton.className = "edit-button";
    editButton.textContent = "✎";
    editButton.title = "Edit task and priority";
    editButton.setAttribute("aria-label", "Edit task and priority");
    editButton.addEventListener("click", () => {
      editingId=task.id; taskInput.value=task.text;
      document.querySelector(`input[name="priority"][value="${task.priority}"]`).checked=true;
      addButton.textContent="Save changes";cancelEdit.hidden=false;taskInput.focus();
    });
    item.append(completeButton, text, priority, editButton, deleteButton);
    taskList.appendChild(item);
  }
}

function resetEditor(){editingId=null;form.reset();addButton.textContent='+ Add intention';cancelEdit.hidden=true;}
cancelEdit.addEventListener('click',resetEditor);
form.addEventListener('submit',async event=>{
  event.preventDefault();
  const text=taskInput.value.trim();if(!text)return;
  const priority=Number(document.querySelector('input[name="priority"]:checked').value);
  addButton.disabled=true;
  try {
    const response=await chrome.runtime.sendMessage({type:editingId?'EDIT_TASK':'ADD_TASK',taskId:editingId,text,priority});
    if(!response?.ok)throw new Error(response?.error||'Could not save task.');
    resetEditor();taskInput.focus();await loadTasks();
  }catch(e){statusMessage.textContent=e.message;}finally{addButton.disabled=false;}
});
enabledInput.addEventListener('change',async()=>{
  enabledInput.disabled=true;
  try{const {nudgrPrefs}=await chrome.storage.local.get('nudgrPrefs');const r=await chrome.runtime.sendMessage({type:'SAVE_PREFS',prefs:{...normalizePrefs(nudgrPrefs),enabled:enabledInput.checked}});if(!r?.ok)throw new Error(r?.error||'Could not save settings.');}
  catch(e){statusMessage.textContent=e.message;}finally{enabledInput.disabled=false;await loadTasks();}
});
async function toggleTask(id,sourceButton){
  const task=tasks.find(t=>t.id===id);if(!task)return;
  const response=await chrome.runtime.sendMessage({type:'SET_TASK_COMPLETED',taskId:id,completed:!task.completed});
  if(!response?.ok){statusMessage.textContent=response?.error||'Could not update task.';return;}
  if(!task.completed&&sourceButton)celebrateFrom(sourceButton);
  await loadTasks();
}
async function deleteTask(id){
  const response=await chrome.runtime.sendMessage({type:'DELETE_TASK',taskId:id});
  if(!response?.ok){statusMessage.textContent=response?.error||'Could not delete task.';return;}
  await loadTasks();
}

testNudgeButton.addEventListener("click", async () => {
  const incomplete = tasks.filter(task => !task.completed);

  if (incomplete.length === 0) {
    statusMessage.textContent = "Add an unfinished task first.";
    return;
  }

  statusMessage.textContent = "Selecting a task and contacting the Nudgr Worker…";
  const progressStarted = Date.now();
  const progressTimer = setInterval(() => {
    const seconds = Math.floor((Date.now() - progressStarted) / 1000);
    statusMessage.textContent = seconds < 8
      ? `Contacting the Nudgr Worker… ${seconds}s`
      : seconds < 25
        ? `Waiting for Gemini to prepare a first step… ${seconds}s`
        : `Still waiting for AI generation (${seconds}s). This can take up to 45 seconds…`;
  }, 1000);

  testNudgeButton.disabled = true;
  try {
    const response = await chrome.runtime.sendMessage({ type: "TEST_NUDGE" });
    statusMessage.textContent = response?.ok
      ? `Nudged: "${response.task.text}" (priority ${response.task.priority})`
      : response?.error || "Could not create notification.";
  } catch (error) {
    statusMessage.textContent = error.message;
  } finally {
    clearInterval(progressTimer);
    testNudgeButton.disabled = false;
  }
});

const testFollowupButton = document.getElementById("testFollowupButton");

testFollowupButton.addEventListener("click", async () => {
  statusMessage.textContent = "Sending test follow-up…";

  try {
    const response = await chrome.runtime.sendMessage({
      type: "TEST_FOLLOWUP"
    });

    if (response?.ok) {
      statusMessage.textContent = "Test follow-up sent!";
    } else {
      statusMessage.textContent =
        response?.error || "Could not send follow-up.";
    }
  } catch (error) {
    statusMessage.textContent = error.message;
  }
});

loadTasks();

// Keep the card in sync when the user responds in the follow-up window.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.latestSession || changes.activeSession || changes.tasks || changes.nudgrPrefs)) loadTasks();
});

const settingsButton=document.getElementById("open-settings");
settingsButton.addEventListener("click",()=>chrome.runtime.openOptionsPage());
async function updateDeveloperControls(){const {nudgrPrefs={}}=await chrome.storage.local.get("nudgrPrefs");document.querySelector(".nudge-settings").hidden=!nudgrPrefs.developerMode;}
updateDeveloperControls();
chrome.storage.onChanged.addListener((changes,area)=>{if(area==="local"&&changes.nudgrPrefs)updateDeveloperControls();});
setInterval(()=>{renderActiveTask().catch(console.error);},30000);
