# Broker integrations

Core app, credentials, storage, and adapters run on your own server. The five external tools are optional, not dependencies for report creation. Set these variables only on the server; see [.env.example](../.env.example). No Zapier or Firebase service is required.

| Target | Implemented workflow | Live verification gate |
| --- | --- | --- |
| [Bridge / All Jersey MLS](https://bridgedataoutput.com/docs/explore) | Find active residential listing by MLS ID, inspect key fields, then import into one buyer scenario. Unknown tax or HOA stays blank. | Approved IDX dataset and token. Rights must permit use in share links **and** PDFs; configure the required attribution and allowed link lifetime. No private remarks or photos. |
| [Follow Up Boss](https://docs.followupboss.com/reference/notes-post) | Confirm an existing contact by ID; explicitly add a generic buyer/seller report note. | Least-privileged API key and a test contact you control. |
| [BoldTrail (kvCORE)](https://api-docs.irelabs.dev/boldtrail/front-office/api-reference/v2/contact-management) | Same existing-contact workflow using the official v2 API. | Token scoped to contact lookup and note writes, with access to an authorized test contact. |
| [Lofty](https://developer.lofty.com/api-reference/communication/create-note) | Same existing-lead workflow, preserving full-length lead IDs. | API key with Leads VIEW and Notes ADD, with access to an authorized test lead. |
| [Lone Wolf Transactions (zipForm Plus)](https://apidocs.lwolf.com/doc/zipform-api/operation/operation-post-transactions-parameter-documents-file) | Confirm an existing transaction and explicitly upload the dated, saved report PDF. Manual download works without partner access. | Licensed partner shared key and permitted context or linked external ID; test in staging first. Confirm who can access the transaction. |

A CRM note contains only the report type and generic activity text; it does not create leads, send messages, copy financial assumptions, or include the client link. Destination verification is valid for five minutes and authorizes one write in the current session. The zipForm upload includes the full report and is not retried automatically if the write is unconfirmed.

Only enable MLS report import once the broker and vendor have approved the actual report usage, including attribution, retention, photos policy, and removal obligations. An imported listing snapshot does not auto-refresh if the source listing changes. Link expiration does not retract downloaded PDFs. Choose an allowed lifetime at or below the license limit; if the license doesn't allow snapshots or exports, leave MLS turned off.

Browser tests exercise all five through the real app server against local fixture responses. They are not vendor acceptance tests. Before enabling a provider for clients, repeat its flow with a broker-owned test record and inspect the destination directly.
