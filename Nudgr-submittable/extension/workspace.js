document.addEventListener("DOMContentLoaded", async () => {

  const result = await chrome.storage.local.get([
    "currentNudge"
  ]);

  const currentNudge = result.currentNudge;

  const requestedSession = new URLSearchParams(location.search).get("session");
  if (!currentNudge || currentNudge.activeUntil <= Date.now() || (requestedSession && requestedSession !== currentNudge.sessionId)) {
    document.getElementById("taskText").textContent =
      "No prepared nudge found.";
    return;
  }

  const { taskText, action } = currentNudge;
  if (!action) {
    document.getElementById('taskText').textContent = taskText;
    document.getElementById('actionTitle').textContent = 'No prepared first step found.';
    return;
  }

  document.getElementById("taskText").textContent =
    taskText;

  document.getElementById("actionTitle").textContent =
    action.title;

  const contentContainer =
    document.getElementById("actionContent");

  const buttonContainer =
    document.getElementById("actionButtons");


  /*
    LINK
  */

  if (action.actionType === "link") {

    const description =
      document.createElement("div");

    description.className = "prepared-content";
    description.textContent = action.content;

    contentContainer.appendChild(description);


    const link =
      document.createElement("a");

    link.className = "primary-action";
    link.textContent =
      action.buttonLabel || "Open prepared search";

    link.href = action.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";

    buttonContainer.appendChild(link);
  }


  /*
    GENERATED CONTENT
  */

  else if (action.actionType === "generated_content") {

    const editor =
      document.createElement("textarea");

    editor.className = "draft-editor";
    editor.value = action.content;

    contentContainer.appendChild(editor);


    const copyButton =
      document.createElement("button");

    copyButton.className = "primary-action";
    copyButton.textContent =
      action.buttonLabel || "Copy draft";

    copyButton.addEventListener(
      "click",
      async () => {

        await navigator.clipboard.writeText(
          editor.value
        );

        copyButton.textContent = "Copied ✓";

        setTimeout(() => {
          copyButton.textContent =
            action.buttonLabel || "Copy draft";
        }, 1500);
      }
    );

    buttonContainer.appendChild(copyButton);
  }


  /*
    PRACTICE QUESTION
  */

  else if (action.actionType === "practice_question") {

    const question =
      document.createElement("div");

    question.className = "prepared-content";
    question.textContent = action.content;

    contentContainer.appendChild(question);


    const revealButton =
      document.createElement("button");

    revealButton.className = "primary-action";
    revealButton.textContent = "Reveal answer";

    buttonContainer.appendChild(revealButton);


    const answerBox =
      document.createElement("div");

    answerBox.className = "answer-box";
    answerBox.hidden = true;

    const answerLabel =
      document.createElement("div");

    answerLabel.className = "answer-label";
    answerLabel.textContent = "ANSWER";

    const answerText =
      document.createElement("div");

    answerText.textContent =
      action.answer ||
      "No answer was prepared for this question.";

    answerBox.appendChild(answerLabel);
    answerBox.appendChild(answerText);

    contentContainer.appendChild(answerBox);


    revealButton.addEventListener(
      "click",
      () => {

        const isHidden = answerBox.hidden;

        answerBox.hidden = !isHidden;

        revealButton.textContent =
          isHidden
            ? "Hide answer"
            : "Reveal answer";
      }
    );
  }


  /* REFLECTION — responses stay in local extension storage for at most 24 hours. */
  else if (action.actionType === "reflection") {
    const questions = Array.isArray(action.reflectionQuestions)
      ? action.reflectionQuestions.filter(q => typeof q === "string" && q.trim()).slice(0, 3)
      : [];
    if (!questions.length) {
      contentContainer.textContent = "No reflection questions were prepared.";
      return;
    }

    const key = `reflectionAnswers:${currentNudge.sessionId || currentNudge.taskId}`;
    const ttl = 24 * 60 * 60 * 1000;
    const saved = (await chrome.storage.local.get(key))[key];
    let answers = saved && saved.expiresAt > Date.now() && Array.isArray(saved.answers)
      ? questions.map((_, i) => typeof saved.answers[i] === "string" ? saved.answers[i] : "")
      : questions.map(() => "");
    if (saved && saved.expiresAt <= Date.now()) await chrome.storage.local.remove(key);
    const fields = [];
    let writeQueue = Promise.resolve();
    const save = () => {
      const snapshot = fields.map(field => field.value);
      answers = snapshot;
      // Serialize writes so an earlier keystroke cannot overwrite a later one.
      writeQueue = writeQueue.then(() => chrome.storage.local.set({
        [key]: { answers: snapshot, expiresAt: Date.now() + ttl }
      })).catch(console.error);
    };
    questions.forEach((question, index) => {
      const wrapper = document.createElement("div");
      wrapper.className = "reflection-item";
      const label = document.createElement("label");
      label.className = "reflection-label";
      label.textContent = `${index + 1}. ${question}`;
      label.htmlFor = `reflection-${index}`;
      const textarea = document.createElement("textarea");
      textarea.id = `reflection-${index}`;
      textarea.className = "reflection-editor";
      textarea.rows = 3;
      textarea.placeholder = "Your thoughts...";
      textarea.value = answers[index];
      textarea.addEventListener("input", save);
      wrapper.append(label, textarea);
      contentContainer.appendChild(wrapper);
      fields.push(textarea);
    });
    const notice = document.createElement("p");
    notice.className = "reflection-notice";
    notice.textContent = "Your answers are saved temporarily on this device, not sent to AI, and automatically cleared after 24 hours. Copy anything you want to keep.";
    contentContainer.appendChild(notice);
    const copy = document.createElement("button");
    copy.className = "primary-action";
    copy.textContent = "Copy questions & answers";
    copy.addEventListener("click", async () => {
      const output = questions.map((q, i) => `${i + 1}. ${q}\n${fields[i].value}`).join("\n\n");
      try {
        await navigator.clipboard.writeText(output);
        copy.textContent = "Copied ✓";
        setTimeout(() => { copy.textContent = "Copy questions & answers"; }, 1500);
      } catch (error) { console.error("Copy failed:", error); }
    });
    buttonContainer.appendChild(copy);
    const clear = document.createElement("button");
    clear.className = "reflection-clear";
    clear.textContent = "Clear answers";
    clear.addEventListener("click", async () => {
      fields.forEach(field => { field.value = ""; });
      await writeQueue;
      await chrome.storage.local.remove(key);
    });
    buttonContainer.appendChild(clear);
  }

  /* SIMPLE ACTION — no completion button. */
  else if (action.actionType === "simple_action") {
    const instruction = document.createElement("div");
    instruction.className = "prepared-content";
    instruction.textContent = action.content;
    contentContainer.appendChild(instruction);
  }


});
