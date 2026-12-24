# Testing the box

[Version française](tester-la-box.md)

The box is a **preview**. Your test is most useful for finding what stops someone who has never seen the project.

1. **Take a spare machine**: an old PC, a mini PC or a virtual machine, with Debian 12 or later or Ubuntu 22.04 or later ([what you need](box.en.md#what-you-need)). Not the machine that already runs your services. Never done that? [Before you start](avant-de-commencer.en.md) begins with an old PC, step by step.
2. **Keep your originals.** Put nothing in it that you do not have a copy of elsewhere.
3. **Install it** ([box.en.md](box.en.md#install)) and note the time when you start and when you finish.
4. **Follow "To begin"**, at the top of the home page of the box: the certificate, the passwords, a first paper, your phone, the address to reserve, the backup. Then try what you would really use: the calendars and the photos on your phone ([phones](telephones.en.md)), the budget… Connecting an AI assistant can wait ([assistants](clients.en.md)).
5. **Tell us** what got in your way, even if you found the answer yourself, with the ["Help with the box"](https://github.com/hearthold-app/hearthold/issues/new?template=aide-box.yml) form (it needs a free GitHub account). Add the text of `sudo box report` after reading it: it holds no name, address or paper title.

A data leak or a security problem? Never in public: [report it privately](https://github.com/hearthold-app/hearthold/security/advisories/new).

To remove everything: `sudo box uninstall` keeps your data, `sudo box uninstall --purge` deletes it.
