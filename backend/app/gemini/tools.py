"""
Function calling tool definitions for Gemini Live API.
These are declared at session start and Gemini can call them mid-conversation.
"""

from google.genai import types


def get_tool_declarations() -> list[types.Tool]:
    """
    Returns tool declarations for the Gemini Live session.
    Uses proper typed objects from the google-genai SDK.
    """

    search_knowledge_base = types.FunctionDeclaration(
        name="search_knowledge_base",
        description=(
            "Search the student's uploaded documents for specific information. "
            "Use this when the student asks about something not covered in the "
            "pre-loaded context, or when you need more detailed information about "
            "a topic from their materials."
        ),
        parameters=types.Schema(
            type="OBJECT",
            properties={
                "query": types.Schema(
                    type="STRING",
                    description="The search query to find relevant content"
                )
            },
            required=["query"]
        ),
    )

    show_whiteboard = types.FunctionDeclaration(
        name="show_whiteboard",
        description=(
            "Display visual content on the student's whiteboard. Use this for "
            "math equations (LaTeX), step-by-step solutions, images from documents, "
            "tables, or any content that benefits from visual display."
        ),
        parameters=types.Schema(
            type="OBJECT",
            properties={
                "title": types.Schema(
                    type="STRING",
                    description="Title for the whiteboard content"
                ),
                "elements": types.Schema(
                    type="ARRAY",
                    description="List of content elements to display",
                    items=types.Schema(
                        type="OBJECT",
                        properties={
                            "type": types.Schema(
                                type="STRING",
                                description="Element type: heading, text, latex, image, table, or step"
                            ),
                            "content": types.Schema(
                                type="STRING",
                                description="The content to display"
                            ),
                        },
                        required=["type", "content"]
                    )
                )
            },
            required=["elements"]
        ),
    )

    request_upload = types.FunctionDeclaration(
        name="request_upload",
        description=(
            "Ask the student to upload a file. Use when the student mentions "
            "wanting to share materials or when they ask for help with a specific problem."
        ),
        parameters=types.Schema(
            type="OBJECT",
            properties={
                "upload_type": types.Schema(
                    type="STRING",
                    description="What type of file: document, image, or any"
                ),
                "message": types.Schema(
                    type="STRING",
                    description="Friendly message to show alongside the upload button"
                )
            },
            required=["upload_type"]
        ),
    )

    clear_whiteboard = types.FunctionDeclaration(
        name="clear_whiteboard",
        description="Clear the whiteboard when moving to a new topic.",
    )

    return [
        types.Tool(
            function_declarations=[
                search_knowledge_base,
                show_whiteboard,
                request_upload,
                clear_whiteboard,
            ]
        )
    ]