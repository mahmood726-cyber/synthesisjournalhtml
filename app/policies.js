// The journal's publishing policies, written to cover what COPE, DOAJ, OASPA and
// WAME ask a journal to state (Principles of Transparency, version 5.0) and what
// PubMed Central asks to see. The wording is this project's own.
//
// Every journal has them from the first day. Until its publisher adopts them they
// are shown as drafts, because a policy is a promise and only the publisher can
// make it. Any policy can be rewritten; the journal's wording then replaces this.

const first = (text) => String(text ?? '').split('\n').map((line) => line.trim()).find(Boolean) ?? '';

/** What the policies say about this journal in particular */
function facts(journal) {
	const about = journal.about ?? {};
	return {
		name: journal.name,
		publisher: first(about.publisher),
		owner: String(about.publisher ?? '').trim(),
		contact: journal.contact_email ?? '',
		address: String(about.address ?? '').trim(),
		fees: String(about.fees ?? '').trim(),
		licence: String(about.licence ?? '').trim(),
		frequency: String(about.frequency ?? '').trim(),
		preservation: String(about.preservation ?? '').trim(),
		scope: String(about.scope ?? '').trim(),
		model: journal.review_model,
		pipeline: journal.pipeline ?? {},
		auto: Boolean(journal.preprints_auto),
	};
}

const REVIEW = {
	double_anonymous: 'Review is double-anonymous: reviewers are not told who the authors are, and authors are not told who the reviewers are. Authors send a second copy of the manuscript with names removed, and only that copy is shown to reviewers.',
	single_anonymous: 'Review is single-anonymous: reviewers know who the authors are, and authors are not told who the reviewers are.',
	open: 'Review is open: authors and reviewers are known to one another.',
};

const writeTo = (f, about) => (f.contact ? `${about} ${f.contact}.` : '');

const WITHHELD = {
	double_anonymous: 'Those other reviewers are not told who the authors are, and authors are not told who they are.',
	single_anonymous: 'Those other reviewers know who the authors are, and authors are not told who they are.',
	open: '',
};

/**
 * What the journal's system does by itself, from the settings now in force, so
 * that the published words cannot drift from what happens
 */
function pipelineWords(f) {
	const p = f.pipeline;
	if (!p.checks) return [];
	const n = p.external;
	const many = n === 1 ? 'one further reviewer' : `${n} further reviewers`;
	return [
		`Each manuscript and revision is first read by automated checks.${p.returns
			? ' Where they find something to correct, it is sent back to the authors by itself. That is not a rejection, and authors can ask for an editor to look instead.'
			: ' An editor sees what they find.'}`,
		p.assessment && `Each manuscript is assessed by the editor-in-chief and by ${many}. The editor-in-chief knows who the authors are, sees the other reports only after saving their own assessment, and may also decide on the same manuscript. Their assessment is not anonymous: authors receive it as the editor-in-chief’s. They take no part in a manuscript they wrote or have declared an interest in; another editor then assesses it.`,
		p.assessment && WITHHELD[f.model],
		!p.assessment && n && `Manuscripts are assessed by at least ${n === 1 ? 'one reviewer' : `${n} reviewers`}.`,
		p.invites && 'Reviewers are invited automatically, leaving out anyone the system can see to be connected with the authors.',
		p.release && 'When every report is in, the reports are sent to the authors automatically, saying that no editor has decided yet. Nothing is sent, and an editor reads first, when a report recommends rejection, when one is content and another asks for major revision, when a report is empty, or when a reviewer has written to the editor.',
		p.nominations && 'Authors name four people who could review other manuscripts. A person named joins only by their own choice, and does not review the work of whoever named them or of that person’s co-authors, nor the other way round.',
		p.approval && 'An editor approves each new reviewer before the system first invites them.',
		'No manuscript is accepted or rejected by an automated system: an editor decides.',
	].filter(Boolean);
}

/** [id, title, group, what must be filled in first, the paragraphs] */
const LIST = [
	['aims', 'Aims and scope', 'The journal', ['scope'], (f) => [
		f.scope,
		'The journal considers work within this scope that is original, soundly designed, honestly reported and useful to its readers. A negative or confirmatory result is not a reason to decline a study.']],
	['ownership', 'Ownership and management', 'The journal', ['publisher', 'address'], (f) => [
		f.owner && `${f.name} is published by:\n${f.owner}`,
		f.address && `Editorial office:\n${f.address}`,
		writeTo(f, 'The editorial office can be written to at'),
		'The publisher provides the means of publication and does not choose or alter what editors accept. Editors and editorial board members are named, with their affiliations, on the editorial board page.']],
	['independence', 'Editorial independence', 'The journal', [], () => [
		'Editors decide what is published, on scholarly merit and relevance to readers alone. The owner, publisher, funders, sponsors and advertisers have no part in individual decisions.',
		'The journal never promises acceptance. No editor or reviewer is paid, or otherwise rewarded, according to the number of articles accepted. Paying a charge, where there is one, has no bearing on the decision.']],
	['peer-review', 'Peer review', 'Review and decisions', [], (f) => [
		REVIEW[f.model] ?? '',
		...(f.pipeline.checks ? [
			...pipelineWords(f),
			'An editor may decline a manuscript that is outside the journal’s scope, incomplete or not ethically reportable, and the authors are told so. Reviewers are chosen for relevant knowledge and must have no competing interest.',
		] : ['An editor first checks that a manuscript is within scope, complete and ethically reportable. A manuscript may be declined at this stage without review, and the authors are told so. Manuscripts that proceed are normally assessed by at least two reviewers with relevant knowledge who have no competing interest, after which an editor decides: accept, ask for revisions, or decline.']),
		'Reviewers treat manuscripts as confidential, judge the work and not the people, support their criticisms with reasons, and say if part of the work is outside their competence. They do not use anything they read before it is published. Reviewers’ comments are passed to authors ' + (f.pipeline.release ? 'as described above, or with the decision' : 'with the decision') + '. Reports are not published.',
		'Research articles, reviews, case reports and protocols are peer reviewed. Editorials, news, letters and notices may not be, and are labelled by their section.',
		'The journal records who was invited, what each review recommended and every decision, with its date.']],
	['editors-own', 'Submissions from editors and board members', 'Review and decisions', [], () => [
		'Editors and board members may submit to the journal. They have no access to their own manuscript’s handling: the journal’s system gives no editorial access to anyone listed as an author or who has declared a conflict, including access gained through an appointment that traces back to an author. Another editor handles the manuscript under the same standards as any other.',
		'A published article by an editor or board member says so in its competing interests statement.']],
	['appeals', 'Appeals and complaints', 'Review and decisions', ['contact'], (f) => [
		'Authors may appeal against a decision by giving specific reasons, such as a factual error or evidence of bias. An editor who did not make the decision, where one is available, considers the appeal; the outcome is final.',
		writeTo(f, 'Complaints about editorial handling, the conduct of an editor or reviewer, or published work can be sent to'),
		'Complaints are acknowledged, looked into without prejudice, and answered with reasons. The journal follows the guidance of the Committee on Publication Ethics (COPE) in handling them.']],
	['ethics', 'Publication ethics', 'Ethics', [], () => [
		'The journal follows the guidance of the Committee on Publication Ethics (COPE), including its core practices and flowcharts, and the recommendations of the International Committee of Medical Journal Editors (ICMJE) where they apply to the work.',
		'Authors, reviewers and editors are expected to act honestly, to declare interests, and to raise concerns. Concerns may be raised by anyone, including anonymously.']],
	['authorship', 'Authorship and contributions', 'Ethics', [], () => [
		'An author has made a substantial contribution to the conception, design, data, analysis or interpretation of the work; has drafted or critically revised it; has approved the version submitted; and agrees to answer for it. Everyone who meets these conditions is listed; others who helped are thanked, with their permission.',
		'The author who submits a manuscript confirms that every author listed has approved it and agrees to be listed. Changes to the list of authors after submission need the agreement of all authors and an explanation to the editor. Disputes are referred to the authors’ institutions where they cannot be settled, following COPE guidance. Gift, guest and ghost authorship are not accepted.']],
	['ai', 'Artificial intelligence', 'Ethics', [], () => [
		'An AI system cannot be an author, because it cannot answer for the work. Authors who used AI tools in writing, analysis or images say which tool, for what, and how they checked the result; they remain responsible for all of it, including every reference. Images of research results must not be generated or altered by such tools.',
		'Reviewers and editors do not put a confidential manuscript, or their assessment of it, into any outside service that may keep or reuse it. Any permitted use of a tool is disclosed to the editor. No manuscript is accepted or rejected by an automated system.']],
	['interests', 'Competing interests', 'Ethics', [], () => [
		'A competing interest is anything that could be seen to bias judgement about the work, financial or not: employment, grants, fees, shares, patents, personal relationships, rivalry or strong prior positions.',
		'Authors declare theirs, or state that there are none, when they submit; the statement is published with the article. Reviewers and editors declare theirs as soon as they know of them and take no part in the manuscript. The publisher declares any interest in what it publishes. An undeclared interest found later is handled under the corrections policy.']],
	['funding', 'Funding and sponsorship', 'Ethics', [], () => [
		'Authors name all sources of funding and support, and say what part funders played in the design, the analysis, the writing and the decision to publish, or state that no funding was received. Sponsored content, if ever accepted, is marked as such, reviewed in the same way, and states the sponsor’s role.']],
	['human', 'Research with people', 'Research ethics', [], () => [
		'Research involving people, their data or their tissue follows the Declaration of Helsinki. The article names the ethics committee that approved it, with the reference number, or says why approval was not needed, and states how consent was obtained. Editors may ask to see the approval.',
		'Participants’ privacy is protected. Information that could identify someone is left out unless it is essential and that person has agreed.']],
	['consent', 'Consent to publish', 'Research ethics', [], () => [
		'Where a person could be recognised from text, images or data, including in a case report, authors confirm that the person, or a parent or legal representative, has given written consent for publication, and the article says so. Authors keep the signed form; the journal does not ask for it to be uploaded unless a question arises.']],
	['animals', 'Research with animals', 'Research ethics', [], () => [
		'Research with animals follows national law and institutional rules, names the approving body, reports according to the ARRIVE guidelines, and shows that suffering was minimised.']],
	['trials', 'Trial registration and reporting', 'Research ethics', [], () => [
		'Clinical trials are registered in a public registry before the first participant is enrolled, and the registry and number are given in the abstract. A trial registered late is considered only with an explanation, which is published. Systematic reviews state where their protocol was registered, if it was.',
		'Authors follow the reporting guideline for their design and say which: CONSORT for trials, SPIRIT for protocols, PRISMA for systematic reviews, STROBE for observational studies, CARE for case reports, STARD for diagnostic studies, and others listed by the EQUATOR Network.']],
	['data', 'Data and code', 'Research ethics', [], () => [
		'Each research article states where its data and analysis code can be found, or why they cannot be shared. Authors are encouraged to place them in a public repository with a permanent identifier, following the FAIR principles and, where they concern communities with rights in the data, the CARE principles. Editors and reviewers may ask to see data to check a result.']],
	['originality', 'Originality, plagiarism and preprints', 'Integrity', [], () => [
		'Submitted work is original, has not been published before and is not being considered elsewhere. Plagiarism is presenting another’s words, ideas or results as one’s own; reusing one’s own published text or data without saying so is also not acceptable. Editors may check manuscripts for copied text and altered images.',
		'A manuscript posted as a preprint may be submitted; authors give its address. Work first presented at a meeting or in a thesis may be submitted if this is stated.']],
	['preprints', 'Preprints', 'Preprints', [], (f) => [
		'The journal may post a manuscript as a preprint when its authors ask for that. This is separate from deciding whether to publish it. A preprint is not peer reviewed, is not an article of the journal and is not endorsed by it. It should not guide clinical practice or be reported as established.',
		'Posting is a choice that authors make for each version, and it is off unless they make it. They confirm that every author agrees, choose a licence, accept that a preprint stays public and citable and can be withdrawn only with a public notice, and confirm that research with people was approved or did not need approval and that nothing posted identifies a patient or participant. Where review is anonymous, they also accept that the preprint names them while the review goes on.',
		f.model === 'double_anonymous'
			&& 'Because this journal reviews double-anonymously and a preprint names its authors, reviewers undertake not to search for or open any preprint or other public version of a manuscript they review, and to tell the editor if they come to know who the authors are. The journal cannot check that this is kept to.',
		f.auto ? 'This journal has switched on automatic posting. A version the authors asked to post, and for which they confirmed every point, is posted at once, by a program, when the journal’s automated checks have passed it; no person reads it first. Those checks look for problems in the text; they cannot tell whether a manuscript identifies a patient, is safe to read before peer review, or is the same document as the one reviewed, so the authors answer for all of that. An editor withdraws a preprint, by publishing the reason, if a problem is found or reported.' : 'A person decides every posting; no program posts anything. An editor without a competing interest checks that the work is within scope, complete and ethically reportable, that no identifying detail was seen and that nothing in it is likely to cause harm if read before review. This is not peer review and does not establish that the work is correct. A refusal gives its reason, may be appealed once, and has no bearing on how the journal considers the manuscript. An appeal is answered by an editor other than the one who refused, unless no other can handle the manuscript; that is then recorded.',
		f.auto ? 'A preprint posted automatically lists no statement about what was looked at: nothing is listed as checked, and it should be taken as not checked by a person. No score or overall mark is given.' : 'Each preprint page lists only what the releasing editor confirmed was looked at, and whether a program or an editor looked. What is not listed should be taken as not checked. No score or overall mark is given.',
		'A revised manuscript may be posted as a new version if the authors ask again. Earlier versions stay readable and say that a newer one exists. Editors withdraw a preprint by publishing the reason; its title, authors, dates and identifiers remain and its text and file are no longer offered. Copies already taken elsewhere cannot be recalled.',
		'If the work is later published as an article of this journal, the preprint points to the article.',
		writeTo(f, 'Requests to withdraw a preprint, and concerns about one, can be sent to')]],
	['misconduct', 'Research misconduct', 'Integrity', [], () => [
		'Allegations of fabrication, falsification, plagiarism, manipulated peer review or other misconduct, before or after publication, are taken seriously. The editor follows the relevant COPE flowchart: the authors are asked to explain, and where the explanation does not resolve the matter their institution or funder is asked to investigate. Those who raise concerns in good faith are protected as far as possible.']],
	['corrections', 'Corrections, retractions and concerns', 'Integrity', [], () => [
		'The published record is not silently changed. An error that matters is put right by a correction notice, dated and linked to the article. An article whose findings cannot be relied upon, or that involves misconduct, is retracted: the notice says why and who is retracting it, and the article remains available, clearly marked. Where doubt cannot yet be resolved, an expression of concern may be published. Retractions follow COPE’s guidelines.']],
	['access', 'Open access and copyright', 'Access and money', ['licence'], (f) => [
		'All articles can be read without payment or registration, from the day of publication.',
		f.licence,
		'The licence and the copyright holder are shown with each article. Third-party material within an article is marked where it has different terms.']],
	['fees', 'Charges and waivers', 'Access and money', ['fees'], (f) => [
		f.fees,
		'Any charge is stated here before submission. Editors and reviewers are not told whether an author has paid or been excused, and charges have no bearing on decisions.']],
	['advertising', 'Advertising and promotion', 'Access and money', [], () => [
		'Advertising, if accepted, is separate from editorial content, plainly marked, and never targeted using readers’ personal information. No advertiser influences what is published. The journal does not send unsolicited bulk invitations to submit.']],
	['schedule', 'Publication schedule', 'Access and money', ['frequency'], (f) => [
		f.frequency,
		'Each article shows the dates on which it was received, accepted and published. A change to the schedule is announced.']],
	['preservation', 'Preservation', 'Access and money', ['preservation'], (f) => [
		f.preservation,
		'If the journal closes, the publisher will keep published articles available or pass them to a service that will.']],
	['privacy', 'Privacy', 'Access and money', ['contact'], (f) => [
		'Names, addresses and other details given to the journal are used to handle manuscripts, to publish and to meet legal duties, and are not sold or given to others for marketing. Reviewers’ identities are protected as the review model requires. The public pages count views and downloads without recording who made them.',
		writeTo(f, 'To see, correct or remove personal details, write to')]],
];

export const POLICIES = LIST.map(([id, title, group, needs]) => ({id, title, group, needs}));

/** The name under which a journal's own wording of a policy is kept */
export const ownKey = (id) => `policy_${id.replace('-', '_')}`;

/**
 * Every policy as it stands for this journal.
 * @returns {{id, title, group, text: string, own: boolean, missing: string[]}[]}
 */
export function policiesOf(journal) {
	const f = facts(journal);
	return LIST.map(([id, title, group, needs, write]) => {
		const own = String(journal.about?.[ownKey(id)] ?? '').trim();
		return {id, title, group, own: Boolean(own),
			// A journal's own words never hide what the system does by itself
			text: own ? [own, ...(id === 'peer-review' ? pipelineWords(f) : [])].join('\n\n')
				: write(f).filter(Boolean).join('\n\n'),
			missing: own ? [] : needs.filter((key) => !f[key]),
			// Adopted by itself: a publisher that adopted the set earlier never saw it
			...(id === 'preprints' && !preprintPolicyAdoptedOn(journal) ? {draft: true} : {})};
	});
}

/** The day the publisher adopted the policies, or null */
export const adoptedOn = (journal) => (/^\d{4}-\d{2}-\d{2}$/.test(journal.about?.policies_adopted ?? '')
	? journal.about.policies_adopted : null);

/** The day the publisher adopted the policy on preprints, or null */
export const preprintPolicyAdoptedOn = (journal) => (
	/^\d{4}-\d{2}-\d{2}$/.test(journal.about?.preprint_policy_adopted ?? '') ? journal.about.preprint_policy_adopted : null);

/** The words for what is missing, as the settings screen names it */
export const NEEDED = {scope: 'aims and scope', publisher: 'publisher', address: 'editorial office address',
	contact: 'contact e-mail', licence: 'licence terms', fees: 'charges', frequency: 'publication schedule',
	preservation: 'preservation arrangements'};

/**
 * The editorial board, one person per line: "Name | Role | Affiliation | ORCID".
 * A line written any other way is shown as it is.
 */
export function boardOf(journal) {
	return String(journal.about?.board ?? '').split('\n').map((line) => line.trim()).filter(Boolean)
		.map((line) => {
			const orcid = /(?:https?:\/\/orcid\.org\/)?(\d{4}-\d{4}-\d{4}-\d{3}[\dXx])/.exec(line);
			const rest = orcid ? line.replace(orcid[0], '').replace(/\bORCID:?/i, '') : line;
			const parts = rest.split('|').map((part) => part.trim().replace(/[,;]+$/, ''));
			const [name, role = '', affiliation = ''] = parts.length > 1 ? parts : [parts[0]];
			return {name, role, affiliation, orcid: orcid ? orcid[1].toUpperCase() : ''};
		}).filter((member) => member.name);
}
