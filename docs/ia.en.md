# Choosing your AI

[Version française](ia.md)

Hearthold works **without AI**: calendar, deadlines, notifications, papers. The AI is for asking questions and sorting. It is off until you choose one, and Hearthold imposes none.

| | At home | An online service |
|---|---|---|
| What leaves the house | nothing | the question and what is needed to answer it (titles and excerpts of papers, deadlines, calendar, subscriptions, dates and places of photos, budget if you show it), after the [privacy rules](confidentialite.en.md) |
| Hardware | a machine that is powerful enough, often with a graphics card | none |
| Quality of the answers | depends a lot on the machine | good with recent models |
| Price | electricity | by use, often a few cents a day |

Either way, the model must be able to **call tools**.

## Before choosing an online service

The consumer subscription (ChatGPT, Claude, Le Chat or Vibe) and access with a key ("API") do not have the same rules. **Hearthold uses access with a key.** Three questions to ask: is my data used to train the models? how long is it kept? in which country?

What the official pages said on **2026-12-25**, for access with a key:

| Service | Training on your data | What to do |
|---|---|---|
| Mistral (France) | possible, with a right to refuse at any time ([source](https://help.mistral.ai/en/articles/455207-can-i-opt-out-of-my-input-or-output-data-being-used-for-training)) | **refuse it in the admin console, privacy section, before creating the key** |
| OpenAI (United States) | no, unless you accept it ([source](https://developers.openai.com/api/docs/guides/your-data)); abuse monitoring logs kept for up to 30 days, with exceptions | do not turn data sharing on |
| Anthropic (United States) | no, unless you accept it ([source](https://privacy.claude.com/en/articles/7996885-is-my-data-used-for-model-training)) | do not join a sharing programme |

These rules change: read the page again before paying. We have no link with these companies. A service that is not in the table is not bad, it was simply not checked.

Set a spending limit at the provider too. Hearthold has its own, in tokens per day; it adds to the other and does not replace it.

## Setting it

On the box: `sudo box ai on`. It asks for the address of the service, the name of the model and the key (not shown), tries one very short question, then sets everything. Nothing is changed if the trial fails. `sudo box ai` shows what is set, `sudo box ai off` stops it and erases the key from the box.

- A model at home: give the address of the machine on your network, not "localhost", even if it runs on the box. It must accept connections from the network.
- Without a keyboard: `sudo box ai on --url ADDRESS --model NAME --key-file FILE`, then delete that file. The key is never accepted in the command: it would stay in the history.

Without the box: see [Asking the house a question](accueil.en.md#asking-the-house-a-question-assistant). Never write the key in the configuration file: it goes in `HEARTHOLD_LLM_KEY`.

## What the AI cannot do

- See a paper your rules keep confidential.
- Pay, send, delete or change anything from the household's screen: its tools only read.
- Be sure for you: under each answer, the papers shown to the AI let you check.
