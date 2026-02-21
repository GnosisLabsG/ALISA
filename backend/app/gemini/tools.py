"""
Function calling tool definitions for Gemini Live API.
These are declared at session start and Gemini can call them mid-conversation.
"""


def get_tool_declarations() -> list:
    """
    Returns tool declarations for the Gemini Live session.
    
    Tools:
    - search_knowledge_base: RAG retrieval from Pinecone
    - show_whiteboard: Display visual content (LaTeX, images, tables, steps)
    - request_upload: Ask student to upload a document or image
    - clear_whiteboard: Clear the whiteboard display
    """

    search_knowledge_base = {
        "name": "search_knowledge_base",
        "description": (
            "Search the student's uploaded documents for specific information. "
            "Use this when the student asks about something not covered in the "
            "pre-loaded context, or when you need more detailed information about "
            "a topic from their materials. Returns relevant text passages that may "
            "include LaTeX equations, images, and tables."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "The search query to find relevant content"
                }
            },
            "required": ["query"]
        },
        # NON_BLOCKING: Gemini can keep talking while we search
        # This prevents awkward silence during retrieval
        "behavior": "NON_BLOCKING"
    }

    show_whiteboard = {
        "name": "show_whiteboard",
        "description": (
            "Display visual content on the student's whiteboard. Use this for: "
            "math equations (LaTeX), step-by-step solutions, images from documents, "
            "tables, or any content that benefits from visual display. "
            "Always explain what you're showing as you display it."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "title": {
                    "type": "string",
                    "description": "Title for the whiteboard content"
                },
                "elements": {
                    "type": "array",
                    "description": "List of content elements to display on the whiteboard",
                    "items": {
                        "type": "object",
                        "properties": {
                            "type": {
                                "type": "string",
                                "description": "Element type: heading, text, latex, image, table, or step"
                            },
                            "content": {
                                "type": "string",
                                "description": (
                                    "The content to display. For latex: the equation without $$. "
                                    "For image: the full URL. For table: HTML table markup. "
                                    "For text/heading/step: the text content."
                                )
                            },
                            "step_number": {
                                "type": "integer",
                                "description": "Step number (only for type 'step')"
                            }
                        },
                        "required": ["type", "content"]
                    }
                }
            },
            "required": ["elements"]
        }
    }

    request_upload = {
        "name": "request_upload",
        "description": (
            "Ask the student to upload a file. Use when the student mentions "
            "wanting to share materials, when you need to see something they're "
            "working on, or when they ask for help with a specific problem. "
            "The upload button will appear in the student's interface."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "upload_type": {
                    "type": "string",
                    "description": "What type of file: 'document' for PDFs/docs, 'image' for photos, 'any' for either"
                },
                "message": {
                    "type": "string",
                    "description": "Friendly message to show alongside the upload button"
                }
            },
            "required": ["upload_type"]
        }
    }

    clear_whiteboard = {
        "name": "clear_whiteboard",
        "description": (
            "Clear the whiteboard when moving to a new topic or when the "
            "visual content is no longer needed."
        ),
        "parameters": {
            "type": "object",
            "properties": {}
        }
    }

    return [
        {
            "function_declarations": [
                search_knowledge_base,
                show_whiteboard,
                request_upload,
                clear_whiteboard,
            ]
        }
    ]