// src/lib/session/tools.ts

import type { Tool } from "@/lib/gemini/types";

export const SESSION_TOOLS: Tool[] = [
  {
    functionDeclarations: [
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
        name: "add_to_whiteboard",
        description:
          "Add visual content to the whiteboard. Each call APPENDS a new item — " +
          "previous items remain visible. The whiteboard panel will automatically " +
          "open when content is added. Use this whenever you need to show " +
          "math equations, step-by-step solutions, images, tables, or code. " +
          "Do NOT use this just to open an empty whiteboard — use open_whiteboard instead.",
        parameters: {
          type: "OBJECT",
          properties: {
            content_type: {
              type: "STRING",
              enum: ["latex", "image", "table", "code", "steps", "text"],
              description: "The type of content to display on the whiteboard",
            },
            content: {
              type: "STRING",
              description:
                "The content to render. LaTeX string for math, URL for images, " +
                "HTML for tables, markdown for steps, code string for code, " +
                "or plain text/markdown for general written content like stories, summaries, essays, notes, etc.",
            },
            title: {
              type: "STRING",
              description: "A short title for this whiteboard item",
            },
          },
          required: ["content_type", "content"],
        },
      },
      {
        name: "get_whiteboard_contents",
        description:
          "Retrieve all items currently displayed on the whiteboard. " +
          "Use this when the student asks about what's on the whiteboard, " +
          "wants a summary of everything shown, or references previous visual content. " +
          "Returns a text representation of all whiteboard items.",
        parameters: {
          type: "OBJECT",
          properties: {},
          required: [],
        },
      },
      {
        name: "clear_whiteboard",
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
        description:
          "Open/show the whiteboard panel without adding any content. " +
          "Use when the student asks to 'open the whiteboard', 'show the board', " +
          "or 'pull up the whiteboard' without requesting specific content. " +
          "If the whiteboard already has items, they will be visible. " +
          "If it's empty, the student will see an empty whiteboard. " +
          "Do NOT use show_whiteboard to open an empty board — that would create " +
          "an unwanted placeholder item.",
        parameters: {
          type: "OBJECT",
          properties: {},
          required: [],
        },
      },
      {
        name: "hide_whiteboard",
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
        name: "show_upload_ui",
        description:
          "Show the document upload button to the student. There is NO upload button " +
          "visible by default — this is the ONLY way for the student to upload files. " +
          "Call this when the student mentions wanting to share, upload, or give you a " +
          "document, PDF, textbook, notes, or other learning material. The button will " +
          "appear with an animation near the conversation controls. After the student " +
          "picks a file, the button disappears and the system handles processing " +
          "automatically — you will receive a system message when it's done.",
        parameters: {
          type: "OBJECT",
          properties: {
            message: {
              type: "STRING",
              description:
                "A short, friendly message shown next to the upload button (e.g., 'Tap here to upload your file')",
            },
          },
          required: ["message"],
        },
      },
      {
        name: "hide_upload_ui",
        description:
          "Hide/dismiss the document upload button from the screen. " +
          "Use this when the student changes their mind about uploading, " +
          "says 'never mind', 'cancel', or otherwise indicates they no longer " +
          "want to upload a document.",
        parameters: {
          type: "OBJECT",
          properties: {},
          required: [],
        },
      },
      {
        name: "show_camera_ui",
        description:
          "Show the camera or image upload interface. Use when the student wants to " +
          "take a photo of a problem, equation, handwritten notes, or a textbook page.",
        parameters: {
          type: "OBJECT",
          properties: {
            message: {
              type: "STRING",
              description:
                "A friendly message to display alongside the camera/upload button",
            },
          },
          required: ["message"],
        },
      },
    ],
  },
];