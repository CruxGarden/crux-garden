# Who runs a Garden?

A family can run Home on its own computers. A developer can change the open source code and distribute a different build. A service can help two Homes connect or store a backup. One visit can involve several of these people. Ask who runs each part and what they can actually see or change.

| Role | What they control | Where to seek help |
| --- | --- | --- |
| Crux Garden as software publisher | Official source, our binaries, updates, defaults and fixes | Use the project’s official distribution channels to check the build. Report reproducible software defects without family data. |
| Household running Home | Devices, people with access to the profile, saved contacts, files, invitations and local copies | The person who manages that Home can end a visit, review contacts and protect local copies. |
| Independent operator or fork | Their build, network, policies and any services they run | Contact that operator through an independently verified channel. A familiar icon or name does not establish who runs it. |
| Crux Garden as a service operator | Only the parts we actually operate, such as a hosted backup, inference endpoint, relay or published site when used | Identify the specific service. Respond within its scope. Operating a relay does not imply access to the contents of a call. |

The repository [license](../../../LICENSE) permits independent use and modification subject to its terms. See the [MIT text](https://opensource.org/license/mit). We distinguish the software license, use of the Crux Garden name, and terms for optional hosted services. We make no determination of liability here. Actual conduct, control, notice and applicable law matter. Have counsel review the service terms and brand guidance before adoption.

## During a visit

- Compare pairing numbers over a channel you trust. A match identifies a connection. A saved device could be used by somebody else. If a familiar contact suddenly needs money, a password or a sign-in code, leave and call a number you already have. This follows [FTC guidance on family impersonation](https://consumer.ftc.gov/consumer-alerts/2023/03/scammers-use-ai-enhance-their-family-emergency-schemes).
- In a personal Connect visit, check the name beside **Leave visit**. Open **Visit safety** to turn off Builder for this visit. You can also block it on an invitation. Chat and calls can continue. Leaving ends the connection. A later visit is a new decision.
- Keep the personal Connect browser address private. Exchange only the visit invitation and reply shown in Connect. **Copy link** in Atlas is a local location. **Invite to build** opens a separate review of the selected project and recipient.
- Joining Builder shares live edits. The inviter must review and save changes locally to update the original. Ending a visit cannot recall material the other person received. Treat what you type there as visible to the other participant. Check the copy before saving it. A project saved through the Connect copy action opens in desktop Builder with **From Connect**. This records the route into Library. It does not authenticate the author or certify the contents.
- Check the recipient, names and sizes before making a file offer. Offering reveals those details. Accepting allows transfer. Never send a private file as proof of identity. A recipient may keep a copy even if you leave or remove them later.
- Treat any instructions inside a project as another person’s content. Leave if a project asks you to enter a password, install software or approve a transfer. If you already shared a secret, use the affected provider’s trusted app to secure the account. For a payment, call the financial institution directly.

## Proposed rules for services we operate

Draft for review. No change to the software license or current terms. Apply only to services we operate. Prohibit impersonation for fraud, credential collection, deceptive payment requests, malicious downloads, unauthorized access and nonconsensual publication. Make the operator and reporting channel clear before use. Do not imply that private Homes are centrally monitored or that we can delete a copy from someone else’s device.

Before public rollout, designate a monitored private reporting channel, a person responsible for triage, response times, an appeal path and a retention policy. A public issue tracker is unsuitable for private incident reports. No new reporting service or automated collection ships with this change.

1. Ask for the affected service, approximate time and a brief description. Request an affected public URL or service reference only when necessary. Never ask for an invitation, private chat, password, sign-in code or backup key.
2. Distinguish an independent installation from an incident involving our release or our infrastructure. Route a product defect to maintainers. For a third-party service, identify the operator without forwarding private material without consent.
3. On our own service, restrict access to the report, preserve only the evidence required, review credible abuse and limit intervention to resources under our control. Escalate urgent threats, legal requests and preservation questions to the designated responders.
4. Explain the outcome and review options. Record the decision, review restrictions, and remove data according to the approved retention policy.

Use [the distribution guide](../distribution.md) for official sources. Keep unsigned test builds visibly separate. A checksum comparison can catch a damaged download. It cannot by itself authenticate a source supplying both the file and the checksum.
