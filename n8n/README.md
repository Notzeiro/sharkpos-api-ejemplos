# n8n-nodes-sharkpos

n8n community node for [SharkPOS API](https://api.sharkpos.cl/docs): Chilean electronic invoicing before the SII.

## Operations

- **Issue Document**: boleta (39, 41), factura (33, 34), credit and debit notes, dispatch guides. *Only Validate* checks
  everything without issuing.
- **Get Document**, **List Documents**, **Download PDF**
- **Validate RUT**
- **Reconcile Bank Movements** with your invoices (needs the management tools add-on)

## Credentials

An API key of your RUT. The environment is the sandbox by default; *Production* issues real tax documents.

## Idempotency

Put the ID of your sale in **Idempotency Key**. Repeating the workflow with the same key returns the first document
instead of issuing a second one.

## Compatibility

Requires n8n with nodes API version 1. License: MIT.
