const PROMPT = `You are Nudgr's first-step action generator. Nudgr helps users overcome the friction of STARTING tasks.



USER TASK: {{TASK}}



GOAL: Prepare ONE small, useful first step that directly advances the user's task. Reduce startup effort rather than merely reminding the user. Prepare or partially complete initial work when that genuinely helps, but do not finish the entire task. Use provided context; do not invent missing details or claim to have done external actions.



Choose EXACTLY ONE supported action type. Never invent another type. Focus on the user's intended action and the obstacle to beginning, not just the subject. Generated content is not inherently better than reflection or a simple action.



1. "link": When access, navigation, or online discovery is the obstacle. Prepare a useful direct URL if reliably known, otherwise a search URL with query filled in. Do not fabricate websites, results, ratings, providers, prices, appointments, or availability; do not claim to have browsed.



2. "practice_question": When a question or written exercise gets the user studying or practicing immediately. Give ONE self-contained, relevant question requiring recall or application and a concise correct answer. Match the supplied topic and level; for vague subjects choose a foundational question. Hands-on practice may be better as simple_action.



3. "generated_content": When prepared text removes blank-page friction. Supply a small, usable beginning: 1–2 email sentences, an outline, minimal code, 2–3 brainstorming ideas, a starter checklist, or a conversation opener. Be specific to known context, editable, and partial rather than completing the task.



4. "reflection": When the user's own priorities, goals, concerns, or circumstances need clarification to begin. Provide TWO thoughtful, distinct, task-specific guided questions; THREE only if a third adds substantial value. Questions should meaningfully challenge the user's thinking, be answerable briefly, and avoid generic prompts or asking what is already known. Pros and cons can be separate questions. Do not choose reflection simply because the task is vague if a concrete start is possible.



5. "simple_action": When an immediate action is more helpful than prepared content, especially for chores, routines, organizing, or hands-on practice. Give ONE small, concrete, directly relevant instruction that can be started now. Not a checklist, motivational statement, or vague advice. No completion button.



SELECTION: Choose what best removes the immediate starting obstacle. Do not default to generated_content, reflection, or practice_question. For underspecified tasks, make a useful low-assumption choice. Do not demand more information before responding. Avoid unnecessary sensitive personal questions. For urgent or high-stakes medical, legal, or financial situations, avoid dangerous or overconfident instructions and prioritize appropriate professional help when needed.



GOOD EXAMPLES:



\- Find an optometrist -> link to a prepared provider search, not instructions to search.

\- Study organic chemistry -> one real practice question, not 'open your notes'.

\- Email professor for recommendation -> 1–2 editable opening sentences, not 'write an email'.

\- Clean bedroom -> put away five misplaced items, not a cleaning essay.

\- Decide whether to change jobs -> two pointed questions about tradeoffs and priorities, not generic encouragement.

\- Brainstorm affordable Boston activities -> 2–3 concrete starter ideas, not a questionnaire.



NOTIFICATION: One short natural teaser describing what is actually prepared, not implying external actions were completed.



DURATION: Estimate a reasonable work session for the OVERALL TASK, not just this first step. Return integer 10–90 minutes or null if too ambiguous. Examples: email 10–15, provider search 20, study organic chemistry 60, clean room 30. Do not ask user for duration.



Return ONLY valid JSON with exactly these fields:



{

 "actionType":"link | practice_question | generated_content | reflection | simple_action",

 "notificationTeaser":"short sentence",

 "title":"short title",

 "content":"prepared content, practice question, simple action, or brief reflection introduction",

 "answer":null,

 "url":null,

 "buttonLabel":null,

 "reflectionQuestions":[],

 "estimatedDurationMinutes":30

}



FIELD RULES: actionType must be one literal type, not the pipe-separated example. notificationTeaser and title nonempty strings. content a nonempty string. answer a nonempty string ONLY for practice_question, otherwise null. url a valid http(s) URL ONLY for link, otherwise null. buttonLabel a short string for link or practice_question, otherwise null. reflectionQuestions an array of 2–3 distinct, nonempty question strings ONLY for reflection, otherwise []. estimatedDurationMinutes an integer 10–90 or null. No markdown fences or extra commentary.`;



const TYPES = new Set([

  "link",

  "practice_question",

  "generated_content",

  "reflection",

  "simple_action"

]);



const MODEL = "gemini-3.8-flash";

const FALLBACK_MODEL = "gemini-3.5-flash-lite"; // optional fallback model

const GEMINI_TIMEOUT_MS = 25000;

const MAX_ATTEMPTS = 1;



function validateAction(action) {

  if (

    !action ||

    typeof action !== "object" ||

    Array.isArray(action) ||

    !TYPES.has(action.actionType)

  ) {

    throw new Error("Unsupported action type");

  }



  for (const field of ["notificationTeaser", "title", "content"]) {

    if (typeof action[field] !== "string" || !action[field].trim()) {

      throw new Error(`Missing ${field}`);

    }

  }



  if (action.actionType === "link") {

    if (typeof action.url !== "string") {

      throw new Error("Missing link URL");

    }



    const url = new URL(action.url);



    if (!["https:", "http:"].includes(url.protocol)) {

      throw new Error("Invalid URL protocol");

    }



    action.url = url.toString();

  } else {

    action.url = null;

  }



  if (action.actionType === "practice_question") {

    if (typeof action.answer !== "string" || !action.answer.trim()) {

      throw new Error("Missing practice answer");

    }

  } else {

    action.answer = null;

  }



  if (action.actionType === "reflection") {

    if (

      !Array.isArray(action.reflectionQuestions) ||

      action.reflectionQuestions.length < 2 ||

      action.reflectionQuestions.length > 3 ||

      !action.reflectionQuestions.every(

        q => typeof q === "string" && q.trim()

      )

    ) {

      throw new Error("Invalid reflection questions");

    }

  } else {

    action.reflectionQuestions = [];

  }



  action.buttonLabel =

    ["link", "practice_question"].includes(action.actionType) &&

    typeof action.buttonLabel === "string" &&

    action.buttonLabel.trim()

      ? action.buttonLabel

      : null;



  const n = action.estimatedDurationMinutes;



  action.estimatedDurationMinutes =

    typeof n === "number" && Number.isFinite(n)

      ? Math.min(90, Math.max(10, Math.round(n)))

      : 30;



  return action;

}



async function callGemini(prompt, env, model) {

  const controller = new AbortController();

  const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);



  try {

    return await fetch(

      "https\://generativelanguage.googleapis.com/v1beta/interactions",

      {

        method: "POST",

        headers: {

          "Content-Type": "application/json",

          "x-goog-api-key": env.GEMINI_API_KEY

        },

        body: JSON.stringify({

          model,

          input: prompt,

          generation_config: {

            thinking_level: "low",

            max_output_tokens: 2000

          }

        }),

        signal: controller.signal

      }

    );

  } finally {

    clearTimeout(timer);

  }

}



const geminiHandler = {

  async fetch(request, env) {

    if (request.method !== "POST") {

      return Response.json(

        { error: "Send a POST request with a task." },

        { status: 405 }

      );

    }



    try {

      const body = await request.json();

      const task =

        typeof body.task === "string" ? body.task.trim() : "";



      if (!task || task.length > 200) {

        return Response.json(

          { error: "Provide a task of 1–200 characters." },

          { status: 400 }

        );

      }



      const prompt = PROMPT.replace(

        "{{TASK}}",

        () => JSON.stringify(task)

      );



      const requestId = crypto.randomUUID();

      // Client-side scheduler makes up to five attempts per block. Use the
      // advanced model first, then the proven fast model for attempts 3–5.
      // Deployment can override model IDs without editing or exposing secrets.
      const attemptNumber = Number.isInteger(body.generationAttempt)
        ? Math.min(5, Math.max(1, body.generationAttempt)) : 1;
      const primaryModel = env.GEMINI_MODEL || MODEL;
      const backupModel = env.GEMINI_FALLBACK_MODEL || FALLBACK_MODEL;
      const selectedModel = attemptNumber >= 3 ? backupModel : primaryModel;




// Call Gemini with a hard timeout and one retry on timeouts / 5xx.

      let response = null;

      let lastError = null;



      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {

        // MAX_ATTEMPTS stays 1: the Chrome scheduler owns spaced retries.
        const model = attempt > 0 && backupModel ? backupModel : selectedModel;



        try {

          response = await callGemini(prompt, env, model);



          if (response.status < 500) break; // success or a real client error



          lastError = `HTTP ${response.status}`;

          console.warn("Gemini 5xx, retrying", {

            requestId,

            attempt,

            status: response.status

          });

        } catch (error) {

          response = null;

          lastError =

            error?.name === "AbortError"

              ? `timeout after ${GEMINI_TIMEOUT_MS} ms`

              : String(error?.message || error);



          console.warn("Gemini fetch failed, retrying", {

            requestId,

            attempt,

            lastError

          });

        }

      }



      if (!response) {

        return Response.json({

          error: "Gemini did not respond in time.",

          requestId,

          details: {

            code: "GEMINI_TIMEOUT",

            message: String(lastError).slice(0, 300)

          },

          hint: "Gemini is slow or overloaded. Check https\://aistudio.google.com/status and retry shortly."

        }, { status: 504 });

      }



      const providerText = await response.text();

      let data;



      try {

        data = JSON.parse(providerText);

      } catch {

        console.error("Gemini non-JSON response", {

          requestId,

          status: response.status,

          responseType: response.headers.get("content-type") || "unknown"

        });



        return Response.json({

          error: "Gemini returned a non-JSON response.",

          requestId,

          details: {

            providerStatus: response.status,

            message: "Non-JSON provider response"

          },

          hint: response.status === 524 || response.status === 504

            ? "Gemini timed out upstream. Retry shortly."

            : "Check Cloudflare Worker logs for the provider response."

        }, { status: 502 });

      }



      if (!response.ok) {

        const providerError = data?.error || {};

        const code =

          typeof providerError.status === "string"

            ? providerError.status

            : "UNKNOWN";



        const message =

          typeof providerError.message === "string"

            ? providerError.message.slice(0, 500)

            : "No provider message available.";



        console.error("Gemini API request failed", {

          requestId,

          providerStatus: response.status,

          code,

          message: "Provider error"

        });



        const hint =

          response.status === 400 || response.status === 404

            ? "Check the Gemini model name and request format in the Worker."

            : response.status === 401 || response.status === 403

              ? "Check GEMINI_API_KEY in Cloudflare Worker secrets and API access."

              : response.status === 429

                ? "Rate limit or quota reached. Check Gemini usage and retry later."

                : response.status >= 500

                  ? "Gemini service error. Retry later and check provider status."

                  : "Check Cloudflare Worker logs and Gemini API configuration.";



        return Response.json({

          error: "Gemini API request failed.",

          requestId,

          details: {

            providerStatus: response.status,

            code,

            message: "Provider error"

          },

          hint

        }, { status: 502 });

      }



      const raw = data.steps

        ?.find(step => step.type === "model_output")

        ?.content

        ?.find(item => item.type === "text")

        ?.text

        ?.trim();



      if (!raw) {

        return Response.json({

          error: "Gemini did not return an action.",

          requestId,

          hint: "Inspect the model output structure in Worker logs."

        }, { status: 502 });

      }



      let action;



      try {

        const cleaned = raw

          .replace(/^```(?:json)?\s*/i, "")

          .replace(/\s*```$/, "")

          .trim();



        action = validateAction(JSON.parse(cleaned));

      } catch (error) {

        console.error("Invalid Gemini action:", error.message);



        return Response.json({

          error: "Gemini returned an invalid action.",

          requestId,

          details: {

            code: "INVALID_ACTION",

            message: error.message

          },

          hint: "Inspect the returned action fields and validation rules in the Worker."

        }, { status: 502 });

      }



      return Response.json({
        action,
        modelUsed: selectedModel
      });



    } catch (error) {

      console.error("Nudgr API error");



      return Response.json({

        error: "Something went wrong in the Nudgr Worker.",

        details: {

          code: "WORKER_EXCEPTION",

          message: "Worker exception"

        },

        hint: "Inspect Cloudflare Worker logs for the exception."

      }, { status: 500 });

    }

  }

};

// Consumer deployment: no D1 binding, no participant tokens, no event ingestion.
export default {
  async fetch(request, env) {
    const path=new URL(request.url).pathname;
    if(path==='/health' && request.method==='GET')return Response.json({ok:true,service:'nudgr-consumer'});
    if(path!=='/generate' && path!=='/')return Response.json({error:'Not found.'},{status:404});
    if(request.method!=='POST')return Response.json({error:'POST required.'},{status:405});
    if(!env.GEMINI_API_KEY||!env.CLIENT_LIMIT||!env.SERVICE_LIMIT)return Response.json({error:'Consumer API is not configured.'},{status:503});
    // Bound the actual incoming stream, not only its Content-Length header.
    try {
      if(Number(request.headers.get('Content-Length')||0)>4096)return Response.json({error:'Request too large.'},{status:413});
      if(!request.body)return Response.json({error:'JSON body required.'},{status:400});
      const reader=request.body.getReader();let bytes=0;const chunks=[];
      while(true){const {value,done}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>4096){await reader.cancel();return Response.json({error:'Request too large.'},{status:413});}chunks.push(value);}
      const body=new Uint8Array(bytes);let at=0;for(const c of chunks){body.set(c,at);at+=c.length;}
      let parsed;try{parsed=JSON.parse(new TextDecoder().decode(body));}catch{return Response.json({error:'Invalid JSON.'},{status:400});}
      if(typeof parsed?.task!=='string'||!parsed.task.trim()||parsed.task.trim().length>200)return Response.json({error:'Provide a task of 1–200 characters.'},{status:400});
      // Approximate per-IP and service-wide-per-location protection. Not authentication or a hard spending cap.
      const ip=request.headers.get('CF-Connecting-IP')||'unknown';
      if(!(await env.CLIENT_LIMIT.limit({key:ip})).success||!(await env.SERVICE_LIMIT.limit({key:'generate'})).success)
        return Response.json({error:'Too many requests. Try again shortly.'},{status:429,headers:{'Retry-After':'60'}});
      const safeRequest=new Request(request.url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({task:parsed.task,generationAttempt:parsed.generationAttempt})});
      return await geminiHandler.fetch(safeRequest,env);
    }catch(e){console.error('Consumer API request failed');return Response.json({error:'Consumer API unavailable.'},{status:503});}
  }
};
