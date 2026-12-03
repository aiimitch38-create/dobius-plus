"""Real transport with synthetic events; no credentials or live provider requests."""
import sys
import unittest
from pathlib import Path
from types import ModuleType, SimpleNamespace as NS
from unittest.mock import MagicMock

package = ModuleType("dobius")
package.__path__ = [str(Path(__file__).parent / "dobius")]
sys.modules["dobius"] = package
from dobius.accounts import Account
from dobius.wire import call_responses, stream_responses

ACCOUNT = Account("openai-codex", "https://chatgpt.com/backend-api/codex", "synthetic")

def message(text):
    return NS(type="message", id="msg_test", role="assistant", status="completed",
              content=[NS(type="output_text", text=text, annotations=[])])

def sdk_for(events):
    sdk = MagicMock()
    sdk.responses.create.return_value.__enter__.return_value = events
    return sdk

class StreamingTests(unittest.TestCase):
    def test_progress_precedes_completion_without_duplicate_text(self):
        finished = []
        def events():
            yield NS(type="response.output_text.delta", delta="Hello Carson")
            finished.append(True)
            yield NS(type="response.completed", response=NS(status="completed", output=[message("Hello Carson")], usage=None))
        sdk = sdk_for(events())
        stream = stream_responses(sdk, ACCOUNT, "test-model", [], None, {})
        first = next(stream)
        self.assertFalse(finished)
        chunks = [first, *stream]
        self.assertEqual("".join(c.choices[0].delta.content or "" for c in chunks if c.choices), "Hello Carson")
        self.assertEqual(chunks[-2].choices[0].finish_reason, "stop")
        sdk.responses.create.return_value.__exit__.assert_called_once()

    def test_truncated_stream_cannot_become_a_successful_answer(self):
        stream = stream_responses(sdk_for([NS(type="response.output_text.delta", delta="Partial")]), ACCOUNT, "test-model", [], None, {})
        self.assertEqual(next(stream).choices[0].delta.content, "Partial")
        with self.assertRaises(RuntimeError):
            list(stream)

    def test_developer_identity_survives_without_mutating_input(self):
        messages = [{"role": "developer", "content": "You are Adam. The user is Carson."}]
        sdk = sdk_for([NS(type="response.completed", response=NS(status="completed", output=[message("Adam and Carson")], usage=None))])
        call_responses(sdk, ACCOUNT, "test-model", messages, None, {})
        self.assertIn(messages[0]["content"], sdk.responses.create.call_args.kwargs["instructions"])
        self.assertEqual(messages[0]["role"], "developer")

if __name__ == "__main__":
    unittest.main()
