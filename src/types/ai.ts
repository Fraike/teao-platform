export interface AiSource { title: string; url: string }
export interface AiMessage { role: 'user' | 'assistant'; content: string }
export interface AiAnswer { conversationId?: string; content: string; sources: AiSource[] }
export interface AiToolResult { data: unknown; sources: AiSource[] }
export type AiReader = (path: string) => Promise<unknown>;
export interface AiToolCall { id: string; type: 'function'; function: { name: string; arguments: string } }
export interface AiWireMessage { role: string; content: string | null; tool_calls?: AiToolCall[]; tool_call_id?: string }

export interface AiConversationState { scope: string; messages: AiMessage[]; expires: number }
