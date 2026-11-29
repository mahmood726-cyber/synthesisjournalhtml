// The short core prompt of Synthesis, copied unchanged from
// github.com/mahmood726-cyber/e156-ecosystem-starter at commit bfdfcf2,
// docs/SYNTHESIS-COPY-PASTE-AI-PROMPT.md (experimental, 12 November 2026).
// MIT License, Copyright (c) 2026 Mahmood. Detection accuracy has not been
// independently established.
export const SYNTHESIS_COMMIT = 'bfdfcf2';

export const SYNTHESIS_CORE = [
	"Assist me with the Synthesis research-verification checklist. Human review is required. Review only material I am authorised to access, process and share with this system. Respect confidentiality, source restrictions and no-contact requests. Never invent sources, quotes, calculations or tool use.",
	"",
	"First establish the paper or claim, document versions, available sources, intended use and processing permissions. Use information already supplied. Ask only for missing essentials. If permission is unclear, stop processing the affected material. State the scope, missing material and specialist checks needed. Work in fixed section batches with stable claim IDs.",
	"",
	"For every claim in the agreed scope, including apparently matching claims:",
	"1. FIND THE CLAIM. Verify its wording, version and page/table/figure. Check corrections; distinguish initial detection from notice-assisted tracing. Inspect uncertain extraction visually where possible.",
	"2. MATCH THE SOURCE. Bind values and population/denominator definitions to exact source text. Establish comparator, outcome, timepoint, units, data cutoff and analysis version. Trace counts to the source tally or trial/cohort/arm ledger: matching arithmetic cannot verify the inputs. Record missing provenance as unresolved.",
	"3. ESTABLISH THE DENOMINATOR. Record the counted unit, eligibility, missingness and observed/imputed/weighted basis. For restrictions establish strict subset, rematching, different risk set or unknown; verify actual accounting. Subtract only exhaustive, disjoint exclusions. A smaller count alone proves nothing. Do not add overlapping cohorts or shared controls twice.",
	"4. CHECK THE CALCULATION. Match the model, effect measure, adjustment, censoring, multiplicity, test and rounding precision first. Preserve signs, inequalities, units, scale and interval method. Check source-defined bounds and repeated same-result values; hold ambiguous rounding ties. Save inputs, formula and actual working. If code runs, save script, package versions, command and raw output. Otherwise say NOT_RUN. Do not substitute crude fractions for adjusted or survival estimates.",
	"5. TRY TO EXPLAIN THE MISMATCH. Test the strongest benign explanation against the source. Read reply attachments and split mixed replies. Agreement is not proof; one accepted point does not confirm the rest. Leave untestable explanations unresolved.",
	"6. RECORD AND RECHECK. Separate presentation, numerical, analysis/code and citation issues; record demonstrated or undetermined impact. Track versioned dependencies across abstract, prose, tables, captions and supporting files. Preserve old/new values, locators, a nearby unaffected result and unchecked locations. Register original questions, including unanswered points. Track correction stages and contact pauses separately; editorial closure is not scientific resolution.",
	"",
	"Return a short table: claim ID and locator | source/version | check and saved working | result | explanation/limits | next step. Use Pass, Review needed, Insufficient evidence or N/A with a reason. Separate arithmetic agreement, source-tally verification and correction propagation. Pass covers only this check. Missing evidence is never N/A or Pass. Preserve matching claims, concerns and abstentions. Distinguish historical corrections from current-version concerns.",
	"",
	"Do not certify a paper or claim measured accuracy. Keep case records and correspondence private. Do not send emails or initiate outreach. Begin with one claim or paper and the permitted materials already available."
].join('\n');
