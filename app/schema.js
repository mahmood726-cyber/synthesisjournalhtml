// Facts about the database that the stores need. tests/hosted.test.mjs compares
// every list here with the real rules, so a new migration cannot drift from them.

/** The tables app users may read, each with its key (a steady order for paging) */
export const TABLES = {
	announcements: ['id'],
	appendices: ['id'],
	article_collections: ['submission_id'],
	article_notices: ['id'],
	articles: ['submission_id'],
	assessments: ['id'],
	audit_log: ['id'],
	author_reports: ['submission_id', 'round'],
	automatic_invitations: ['assignment_id'],
	automation: ['journal_id'],
	check_reports: ['id'],
	clocks: ['submission_id'],
	conflicts: ['submission_id', 'user_id'],
	copy_checks: ['submission_id', 'round', 'sha256'],
	crossref_deposits: ['id'],
	decision_templates: ['journal_id', 'decision'],
	decisions: ['id'],
	declarations: ['submission_id', 'round'],
	deposit_funders: ['submission_id'],
	doi_settings: ['journal_id'],
	editor_notes: ['submission_id', 'round'],
	files: ['id'],
	full_text_figures: ['submission_id', 'name'],
	full_texts: ['submission_id'],
	handling: ['submission_id'],
	invitation_gaps: ['submission_id', 'round'],
	issue_covers: ['storage_path'],
	issues: ['journal_id', 'volume', 'number'],
	journal_roles: ['journal_id', 'user_id', 'role'],
	journals: ['id'],
	manuscript_languages: ['submission_id', 'round'],
	message_templates: ['journal_id', 'kind'],
	messages: ['id'],
	nominations: ['id'],
	preprint_appeals: ['decision_id'],
	preprint_decisions: ['id'],
	preprint_links: ['submission_id'],
	preprint_requests: ['id'],
	preprint_versions: ['preprint_id', 'number'],
	preprints: ['id'],
	preparations: ['submission_id', 'round'],
	proofs: ['id'],
	reference_dois: ['submission_id', 'reference_id'],
	report_outcomes: ['submission_id', 'round'],
	review_assignments: ['id'],
	review_pledges: ['submission_id', 'user_id'],
	review_questions: ['id'],
	review_undertakings: ['assignment_id', 'agreed_at'],
	reviewer_approvals: ['journal_id', 'user_id'],
	reviewer_expertise: ['journal_id', 'user_id'],
	reviewer_standing: ['journal_id', 'user_id'],
	reviews: ['assignment_id'],
	revisions: ['submission_id', 'round'],
	rounds: ['submission_id', 'round'],
	screening_disputes: ['submission_id', 'round', 'key'],
	screening_states: ['submission_id', 'round'],
	screenings: ['id'],
	sections: ['id'],
	standing_reviewers: ['journal_id'],
	statements: ['submission_id'],
	submission_authors: ['submission_id', 'position'],
	submissions: ['id'],
	technical_corrections: ['id'],
};

/** Columns holding a date or a time; the screens expect Date values */
export const DATE_COLUMNS = new Set([
	'accepted_at', 'accepted_on', 'added_at', 'approved_at', 'author_due', 'due_at', 'started_at', 'agreed_at', 'answered_at', 'appealed_at', 'at', 'cancelled_at', 'changed_at',
	'checked_at', 'closed_at', 'closes_on', 'confirmed_at', 'content_at', 'corrected_at', 'created_at', 'decided_at', 'disputed_at',
	'due_date', 'expired_at', 'first_posted_at', 'invited_at', 'joined_at', 'made_at', 'reminded_at', 'mail_since',
	'posted_at', 'published_at', 'received_on', 'recorded_at', 'requested_at', 'saved_at', 'send_after', 'sent_at',
	'since', 'submitted_at', 'tried_at', 'updated_at', 'withdrawn_at',
]);

/** Function arguments the database takes as JSON */
export const JSON_ARGUMENTS = new Set(['p_changes', 'p_about', 'p_answers', 'p_authors', 'p_coauthors', 'p_consent', 'p_details',
	'p_full_text', 'p_funders', 'p_nominees', 'p_settings', 'p_statements', 'p_suggested', 'p_opposed', 'p_translations', 'p_report',
	'p_points']);

/** Functions that return rows; every other function returns one value */
export const TABLE_FUNCTIONS = new Set([
	'at_risk', 'author_feedback', 'author_names', 'discussion', 'imported_articles', 'journal_people', 'reviewer_choices',
	'reviewer_commitments', 'withheld_submissions',
]);
