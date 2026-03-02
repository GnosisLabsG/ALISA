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
          "If it's empty, the student will see an empty whiteboard.",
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
          "document, PDF, textbook, notes, or other learning material.",
        parameters: {
          type: "OBJECT",
          properties: {
            message: {
              type: "STRING",
              description:
                "A short, friendly message shown next to the upload button",
            },
          },
          required: ["message"],
        },
      },
      {
        name: "hide_upload_ui",
        description:
          "Hide/dismiss the document upload button from the screen. " +
          "Use this when the student changes their mind about uploading.",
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