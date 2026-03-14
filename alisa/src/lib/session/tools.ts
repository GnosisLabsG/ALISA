// src/lib/session/tools.ts
//
// Function declarations for the Gemini Live session.
//
// Tool definitions follow the Google GenAI SDK's FunctionDeclaration schema
// and are passed to the Live API setup message. See:
// https://ai.google.dev/gemini-api/docs/live-api/tools
//
// Tools marked with behavior: "NON_BLOCKING" execute asynchronously —
// the AI continues speaking while the tool runs in the background.
// The `scheduling` field in the tool response controls what happens
// when the result arrives:
//   - "SILENT": absorb silently (whiteboard writes, UI toggles)
//   - "WHEN_IDLE": process after current speech (attachment UI)
//   - "INTERRUPT": stop and process immediately (not used here)
//
// Blocking tools (no behavior field) pause the conversation until
// the response is received. Used for tools where the AI needs
// the result to continue (search, reading inputs).

import type { Tool } from "@/lib/gemini/types";

export const SESSION_TOOLS: Tool[] = [
  {
    functionDeclarations: [
      // -----------------------------------------------
      // BLOCKING — AI needs the result to answer
      // -----------------------------------------------
      {
        name: "search_knowledge_base",
        description:
          "Search the student's uploaded knowledge base for specific information. " +
          "Use this when the pre-loaded context doesn't contain enough detail to answer " +
          "the student's question, or when they ask about something not covered in the " +
          "initial context.",
        parameters: {
          type: "OBJECT",
          properties: {
            query: {
              type: "STRING",
              description:
                "The search query based on what the student is asking about",
            },
          },
          required: ["query"],
        },
      },
      {
        name: "get_whiteboard_contents",
        description:
          "Retrieve all items currently displayed on the whiteboard. " +
          "Use this when the student asks about what's on the whiteboard, " +
          "wants a summary of everything shown, or references previous visual content. " +
          "Returns a text representation of all whiteboard items including their IDs " +
          "(needed for edit_whiteboard_item and remove_whiteboard_item).",
        parameters: {
          type: "OBJECT",
          properties: {},
          required: [],
        },
      },
      {
        name: "get_user_inputs",
        description:
          "Read all input values that the student has typed into a whiteboard section's " +
          "input zones ({{input:id:placeholder}} fields). Use this to check the student's " +
          "answers before grading or giving feedback.\n\n" +
          "Returns a map of { inputId: value } for all input zones in the section, " +
          "plus whether the inputs are currently locked.",
        parameters: {
          type: "OBJECT",
          properties: {
            itemId: {
              type: "STRING",
              description: "The ID of the whiteboard item containing the input zones.",
            },
          },
          required: ["itemId"],
        },
      },

      // -----------------------------------------------
      // NON_BLOCKING — AI keeps talking, result absorbed silently
      // Uses behavior: "NON_BLOCKING" per the GenAI SDK spec
      // -----------------------------------------------
      {
        name: "add_to_whiteboard",
        behavior: "NON_BLOCKING",
        description:
          "Write content to the whiteboard — like a teacher writing on a board. " +
          "Each call APPENDS a new section below existing content. The whiteboard " +
          "panel opens automatically when you write to it.\n\n" +
          "Write in rich markdown that can freely mix:\n" +
          "- Text and explanations\n" +
          "- Math using $inline$ and $$display$$ LaTeX delimiters\n" +
          "- Code blocks with ```language fences\n" +
          "- Tables using GFM markdown table syntax\n" +
          "- Images using ![alt](url) for knowledge base image URLs\n" +
          "- Numbered lists (rendered as visual step cards)\n" +
          "- Headings, bold, italic, bullet lists\n\n" +
          "Write naturally — combine text with equations, mix explanations with code, " +
          "flow from one idea to the next. Don't separate things that belong together.\n\n" +
          "Example: Instead of making separate calls for an equation and its explanation, " +
          "write it all in one call:\n" +
          '  "## Quadratic Formula\\n\\n$$x = \\\\frac{-b \\\\pm \\\\sqrt{b^2-4ac}}{2a}$$\\n\\n' +
          'where $a$, $b$, $c$ are the coefficients from $ax^2 + bx + c = 0$."\n\n' +
          "Do NOT use this just to open an empty whiteboard — use open_whiteboard instead.",
        parameters: {
          type: "OBJECT",
          properties: {
            content: {
              type: "STRING",
              description:
                "Rich markdown content to write to the whiteboard. Can contain " +
                "text, LaTeX math ($inline$ and $$display$$), ```code blocks```, " +
                "markdown tables, ![images](url), numbered lists, headings, etc.",
            },
          },
          required: ["content"],
        },
      },
      {
        name: "edit_whiteboard_item",
        behavior: "NON_BLOCKING",
        description:
          "Edit content within a specific whiteboard section using find-and-replace. " +
          "Use this to fix typos, update values, change wording, or remove specific " +
          "text (by replacing with empty string). Works on any part of the section's " +
          "markdown content including text, LaTeX, code, etc.\n\n" +
          "To remove text: set newText to an empty string.\n" +
          "To change a word: set oldText to the word and newText to the replacement.\n" +
          "To update an equation: match the exact LaTeX string and replace it.\n\n" +
          "The oldText must match EXACTLY (case-sensitive, including whitespace). " +
          "Use get_whiteboard_contents to see exact current content if unsure.",
        parameters: {
          type: "OBJECT",
          properties: {
            itemId: {
              type: "STRING",
              description:
                "The ID of the whiteboard item to edit (from add_to_whiteboard response or get_whiteboard_contents).",
            },
            oldText: {
              type: "STRING",
              description:
                "The exact text to find in the section's content. Must match exactly.",
            },
            newText: {
              type: "STRING",
              description:
                "The replacement text. Use empty string to delete the matched text.",
            },
          },
          required: ["itemId", "oldText", "newText"],
        },
      },
      {
        name: "remove_whiteboard_item",
        behavior: "NON_BLOCKING",
        description:
          "Remove an entire section from the whiteboard by its ID. " +
          "Use this when a section is no longer needed, the student asks to " +
          "remove something specific, or you want to replace a section entirely " +
          "(remove then add new). Use get_whiteboard_contents to find item IDs.\n\n" +
          "For removing just part of a section, use edit_whiteboard_item instead.",
        parameters: {
          type: "OBJECT",
          properties: {
            itemId: {
              type: "STRING",
              description:
                "The ID of the whiteboard item to remove.",
            },
          },
          required: ["itemId"],
        },
      },
      {
        name: "clear_whiteboard",
        behavior: "NON_BLOCKING",
        description:
          "Remove all items from the whiteboard. Use when the student asks to " +
          "clear the board, start fresh, or reset the visual content.",
        parameters: {
          type: "OBJECT",
          properties: {},
          required: [],
        },
      },
      {
        name: "open_whiteboard",
        behavior: "NON_BLOCKING",
        description:
          "Open/show the whiteboard panel without adding any content. " +
          "Use when the student asks to 'open the whiteboard', 'show the board', " +
          "or 'pull up the whiteboard' without requesting specific content. " +
          "If the whiteboard already has items, they will be visible. " +
          "If it's empty, the student will see an empty whiteboard.",
        parameters: {
          type: "OBJECT",
          properties: {},
          required: [],
        },
      },
      {
        name: "hide_whiteboard",
        behavior: "NON_BLOCKING",
        description:
          "Close/hide the whiteboard panel without clearing its contents. " +
          "The items remain saved and will reappear when the whiteboard is opened again. " +
          "Use when the student says 'close the whiteboard', 'hide the board', " +
          "'put that away', or otherwise wants the panel dismissed but not erased.",
        parameters: {
          type: "OBJECT",
          properties: {},
          required: [],
        },
      },
      {
        name: "lock_inputs",
        behavior: "NON_BLOCKING",
        description:
          "Lock all input zones in a whiteboard section, making them read-only. " +
          "The student's typed answers become static text that can no longer be edited. " +
          "Use this after the student says they're done answering, before you grade their work.\n\n" +
          "Always call get_user_inputs BEFORE lock_inputs so you can read and evaluate " +
          "the answers. Once locked, the inputs show the student's final answers permanently.",
        parameters: {
          type: "OBJECT",
          properties: {
            itemId: {
              type: "STRING",
              description: "The ID of the whiteboard item whose inputs should be locked.",
            },
          },
          required: ["itemId"],
        },
      },
      {
        name: "unlock_inputs",
        behavior: "NON_BLOCKING",
        description:
          "Unlock all input zones in a whiteboard section, making them editable again. " +
          "Use this when the student asks to change their answer, try again, or redo " +
          "an exercise after it was previously locked.",
        parameters: {
          type: "OBJECT",
          properties: {
            itemId: {
              type: "STRING",
              description: "The ID of the whiteboard item whose inputs should be unlocked.",
            },
          },
          required: ["itemId"],
        },
      },
      {
        name: "highlight_whiteboard",
        behavior: "NON_BLOCKING",
        description:
          "Highlight or color specific text within a whiteboard section. " +
          "Wraps the target text with visual styling that persists on the board.\n\n" +
          "Available styles:\n" +
          "- 'highlight' — yellow background highlight (like a highlighter pen)\n" +
          "- 'red' — red text color (for errors, corrections, wrong answers)\n" +
          "- 'green' — green text color (for correct answers, positive feedback)\n" +
          "- 'blue' — blue text color (for emphasis, key terms)\n" +
          "- 'underline' — underlined text (for emphasis)\n\n" +
          "The targetText must match EXACTLY. Use get_whiteboard_contents if unsure of exact text.\n" +
          "You can also write highlight/color markup directly in add_to_whiteboard content:\n" +
          "- ==text== for yellow highlight\n" +
          "- <span style=\"color:red\">text</span> for colored text\n" +
          "- <u>text</u> for underline",
        parameters: {
          type: "OBJECT",
          properties: {
            itemId: {
              type: "STRING",
              description: "The ID of the whiteboard item containing the text to highlight.",
            },
            targetText: {
              type: "STRING",
              description: "The exact text to highlight. Must match exactly (case-sensitive).",
            },
            style: {
              type: "STRING",
              description: "The visual style to apply.",
              enum: ["highlight", "red", "green", "blue", "underline"],
            },
          },
          required: ["itemId", "targetText", "style"],
        },
      },

      // -----------------------------------------------
      // Unified attachment UI (documents + images)
      // -----------------------------------------------
      {
        name: "show_attachment_ui",
        behavior: "NON_BLOCKING",
        description:
          "Show the attachment button so the student can share files with you. " +
          "There is NO attachment button visible by default — this is the ONLY way " +
          "for the student to upload files mid-session.\n\n" +
          "The attachment button accepts BOTH documents and images:\n" +
          "- Documents (PDF, DOCX, TXT, MD) — indexed into the knowledge base for search\n" +
          "- Images (JPEG, PNG, WEBP, GIF) — sent directly to you for visual analysis\n\n" +
          "Call this when the student mentions wanting to share, upload, show, or give you " +
          "any kind of file — whether it's a document, photo, screenshot, handwritten notes, " +
          "textbook page, or other material.\n\n" +
          "Examples of when to call this:\n" +
          "- 'I have a PDF of my notes'\n" +
          "- 'Let me show you a picture of this problem'\n" +
          "- 'I want to upload my textbook'\n" +
          "- 'Can I share a screenshot?'\n" +
          "- 'I took a photo of the equation'",
        parameters: {
          type: "OBJECT",
          properties: {
            message: {
              type: "STRING",
              description:
                "A short, friendly message shown next to the attachment button. " +
                "Tailor it to what the student wants to share.",
            },
          },
          required: ["message"],
        },
      },
      {
        name: "hide_attachment_ui",
        behavior: "NON_BLOCKING",
        description:
          "Hide/dismiss the attachment button from the screen. " +
          "Use this when the student changes their mind about sharing a file.",
        parameters: {
          type: "OBJECT",
          properties: {},
          required: [],
        },
      },

      // -----------------------------------------------
      // Capabilities showcase
      // -----------------------------------------------
      {
        name: "show_capabilities",
        behavior: "NON_BLOCKING",
        description:
          "Show the student a visual overview of your capabilities as interactive buttons " +
          "around the voice orb. Use this when the student asks what you can do, what your " +
          "features are, what tools you have, or anything like 'what are you capable of?', " +
          "'what can you help me with?', 'show me what you can do', etc.\n\n" +
          "The capabilities shown include: whiteboard explanations, knowledge base search, " +
          "file/image attachments, live camera, interactive exercises, and diagrams.\n\n" +
          "Each button is interactive — the student can tap one to activate that feature directly.\n\n" +
          "You should also mention this option in your initial greeting so the student knows " +
          "they can ask about your capabilities at any time.",
        parameters: {
          type: "OBJECT",
          properties: {},
          required: [],
        },
      },
    ],
  },
];

// -----------------------------------------------
// Helper: Set of NON_BLOCKING tool names
// Used by useLiveSession to skip audio gating and
// add scheduling to tool responses.
// -----------------------------------------------

export const NON_BLOCKING_TOOLS = new Set([
  "add_to_whiteboard",
  "edit_whiteboard_item",
  "remove_whiteboard_item",
  "clear_whiteboard",
  "open_whiteboard",
  "hide_whiteboard",
  "lock_inputs",
  "unlock_inputs",
  "highlight_whiteboard",
  "show_attachment_ui",
  "hide_attachment_ui",
  "show_capabilities",
]);

/** Tools that should use WHEN_IDLE scheduling instead of SILENT */
export const WHEN_IDLE_TOOLS = new Set([
  "show_attachment_ui",
  "show_capabilities",
]);