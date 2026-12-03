"""Native conversions are owned by Hermes, including tool name and replay rules."""

import time
from copy import copy
import uuid
from types import SimpleNamespace


def completion(message, finish_reason, model, usage):
    return SimpleNamespace(
        id="dobius-" + uuid.uuid4().hex, object="chat.completion", created=int(time.time()), model=model,
        choices=[SimpleNamespace(index=0, message=message, finish_reason=finish_reason)], usage=usage,
    )


def usage_counts(raw, *, anthropic=False):
    source = getattr(raw, "usage", None)
    prompt = getattr(source, "input_tokens", 0) or 0
    output = getattr(source, "output_tokens", 0) or 0
    cached = getattr(source, "cache_read_input_tokens", 0) if anthropic else getattr(getattr(source, "input_tokens_details", None), "cached_tokens", 0)
    return SimpleNamespace(prompt_tokens=prompt, completion_tokens=output, total_tokens=prompt + output,
                           prompt_tokens_details=SimpleNamespace(cached_tokens=cached or 0))


def reasoning(kwargs):
    effort = kwargs.get("reasoning_effort")
    return {"effort": effort, "enabled": effort != "none"} if effort else None


def call_responses(client, account, model, messages, tools, kwargs):
    events = _response_events(client, account, model, messages, tools, kwargs)
    while True:
        try:
            next(events)
        except StopIteration as done:
            return done.value


def stream_responses(client, account, model, messages, tools, kwargs):
    from agent.acp_openai_bridge import completion_to_stream_chunks
    response = yield from _response_events(client, account, model, messages, tools, kwargs, streaming=True)
    yield from completion_to_stream_chunks(response)
    return response


def _delta_chunk(model, *, content=None, reasoning_content=None):
    delta = SimpleNamespace(role="assistant", content=content, reasoning_content=reasoning_content,
                            reasoning=None, tool_calls=None)
    return SimpleNamespace(model=model, usage=None,
                           choices=[SimpleNamespace(index=0, delta=delta, finish_reason=None)])


def _response_events(client, account, model, messages, tools, kwargs, *, streaming=False):
    from agent.transports.codex import ResponsesApiTransport
    transport = ResponsesApiTransport()
    tool_choice = kwargs.get("tool_choice")
    if isinstance(tool_choice, dict) and tool_choice.get("type") == "function":
        tool_choice = {"type": "function", "name": tool_choice["function"]["name"]}
    # Chat Completions rewrites Codex instructions to developer; Responses
    # extracts only system. Preserve the composed profile prompt at this boundary.
    if messages and messages[0].get("role") == "developer":
        messages = [{**messages[0], "role": "system"}, *messages[1:]]
    native = transport.build_kwargs(
        model, messages, tools, base_url=account.base_url, provider=account.provider,
        is_codex_backend=account.provider == "openai-codex",
        reasoning_config=reasoning(kwargs), max_tokens=kwargs.get("max_completion_tokens") or kwargs.get("max_tokens"),
        replay_encrypted_reasoning=False,
        request_overrides={"tool_choice": tool_choice} if tool_choice else None,
    )
    # Codex subscription responses are SSE-only. Consume a completed response, never an arbitrary partial.
    final = None
    output_items = {}
    text_parts = []
    reasoning_parts = []
    with client.responses.create(**native, stream=True) as events:
        for event in events:
            if streaming and event.type == "response.output_text.delta":
                text_parts.append(event.delta)
                yield _delta_chunk(model, content=event.delta)
            elif streaming and event.type == "response.reasoning_summary_text.delta":
                reasoning_parts.append(event.delta)
                yield _delta_chunk(model, reasoning_content=event.delta)
            if event.type == "response.output_item.done":
                output_items[event.output_index] = event.item
            if event.type in ("response.completed", "response.incomplete", "response.failed"):
                final = event.response
    if final is None:
        raise RuntimeError("Dobius's model stream ended before a final response.")
    if getattr(final, "status", "completed") != "completed":
        raise RuntimeError("The selected model did not complete its response; retry the turn.")
    # Codex can leave the terminal envelope empty after sending completed output items.
    # Preserve those typed items (including tool calls), never partial text or reasoning deltas.
    if not getattr(final, "output", None) and output_items:
        output = [output_items[index] for index in sorted(output_items)]
        if hasattr(final, "model_copy"):
            final = final.model_copy(update={"output": output})
        else:
            final = copy(final)
            final.output = output
    message = transport.normalize_response(final)
    finish = message.finish_reason
    # A generic chat client has no native Responses continuation channel.
    if finish == "incomplete":
        raise RuntimeError("The selected model returned an incomplete response; retry the turn.")
    # The terminal chunk owns tools/usage, but must not repeat text already streamed.
    if text_parts:
        streamed = "".join(text_parts)
        content = message.content or ""
        if content.startswith(streamed):
            message.content = content[len(streamed):] or None
        elif content.strip() == streamed.strip():
            message.content = None
        else:
            raise RuntimeError("Dobius's completed model text disagrees with its stream.")
    if reasoning_parts:
        message.reasoning = None
        if message.provider_data:
            message.provider_data = {key: value for key, value in message.provider_data.items()
                                     if key != "reasoning_content"}
    return completion(message, finish, model, usage_counts(final))


def call_anthropic(client, account, model, messages, tools, kwargs):
    from agent.anthropic_credentials import _is_oauth_token
    from agent.transports.anthropic import AnthropicTransport
    transport = AnthropicTransport()
    oauth = _is_oauth_token(account.token)
    native = transport.build_kwargs(
        model, messages, tools, base_url=account.base_url, is_oauth=oauth,
        max_tokens=kwargs.get("max_completion_tokens") or kwargs.get("max_tokens") or 8192,
        tool_choice=kwargs.get("tool_choice"), reasoning_config=reasoning(kwargs), drop_context_1m_beta=True,
    )
    response = client.messages.create(**native)
    normalized = transport.normalize_response(response, strip_tool_prefix=oauth)
    return completion(normalized, normalized.finish_reason, model, usage_counts(response, anthropic=True))
