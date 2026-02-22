// src/lib/session/tools.ts
//
// Tool declarations for the Gemini Live session.
// These are sent during session setup so Gemini knows
// what functions it can call.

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
        name: "show_whiteboard",
        description:
          "Display visual content on the whiteboard. Use this whenever you need to show " +
          "math equations, step-by-step solutions, images from documents, tables, " +
          "diagrams, or code snippets. The whiteboard appears alongside the voice " +
          "conversation so you can explain while showing.",
        parameters: {
          type: "OBJECT",
          properties: {
            content_type: {
              type: "STRING",
              enum: ["latex", "image", "table", "code", "steps"],
              description: "The type of content to display on the whiteboard",
            },
            content: {
              type: "STRING",
              description:
                "The content to render. LaTeX string for math, URL for images, " +
                "HTML for tables, markdown for steps, or code string for code.",
            },
            title: {
              type: "STRING",
              description: "A short title for the whiteboard panel",
            },
          },
          required: ["content_type", "content"],
        },
      },
      {
        name: "show_upload_ui",
        description:
          "Show the document upload interface to the student. Use when they mention " +
          "wanting to share a document, PDF, textbook, or other learning material " +
          "during the conversation.",
        parameters: {
          type: "OBJECT",
          properties: {
            message: {
              type: "STRING",
              description:
                "A friendly message to display alongside the upload button",
            },
          },
          required: ["message"],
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