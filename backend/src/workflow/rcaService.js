const { v4: uuidv4 } = require('uuid');
const Joi = require('joi');
const postgres = require('../storage/postgres');
const logger = require('../logger');

const rcaSchema = Joi.object({
  workItemId: Joi.string().uuid().required(),
  incidentStart: Joi.date().iso().required(),
  incidentEnd: Joi.date().iso().min(Joi.ref('incidentStart')).required(),
  rootCauseCategory: Joi.string()
    .valid('INFRASTRUCTURE', 'CODE_BUG', 'CONFIGURATION', 'DEPENDENCY', 'CAPACITY', 'SECURITY', 'HUMAN_ERROR', 'UNKNOWN')
    .required(),
  fixApplied: Joi.string().min(10).required(),
  preventionSteps: Joi.string().min(10).required(),
  submittedBy: Joi.string().optional(),
});

async function submitRca(rcaData) {
  const { error, value } = rcaSchema.validate(rcaData);
  if (error) throw new Error(`RCA_VALIDATION_FAILED: ${error.details.map(d => d.message).join(', ')}`);

  const { workItemId, incidentStart, incidentEnd, rootCauseCategory, fixApplied, preventionSteps, submittedBy } = value;

  // Calculate MTTR
  const mttrSeconds = Math.round((new Date(incidentEnd) - new Date(incidentStart)) / 1000);
  if (mttrSeconds < 0) throw new Error('RCA_VALIDATION_FAILED: incidentEnd must be after incidentStart');

  return postgres.transaction(async (client) => {
    // Verify work item exists and is not already CLOSED
    const wiResult = await client.query('SELECT * FROM work_items WHERE id = $1 FOR UPDATE', [workItemId]);
    if (!wiResult.rows.length) throw new Error('Work item not found');
    if (wiResult.rows[0].status === 'CLOSED') throw new Error('RCA_VALIDATION_FAILED: Work item is already closed');

    // Check for duplicate RCA
    const existing = await client.query('SELECT id FROM rca_records WHERE work_item_id = $1', [workItemId]);
    if (existing.rows.length) throw new Error('RCA already submitted for this work item');

    const id = uuidv4();
    await client.query(
      `INSERT INTO rca_records (id, work_item_id, incident_start, incident_end, root_cause_category, fix_applied, prevention_steps, mttr_seconds, submitted_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [id, workItemId, incidentStart, incidentEnd, rootCauseCategory, fixApplied, preventionSteps, mttrSeconds, submittedBy || 'system']
    );

    logger.info('RCA submitted', { rcaId: id, workItemId, mttrSeconds });
    return { id, workItemId, mttrSeconds };
  });
}

async function getRcaForWorkItem(workItemId) {
  const result = await postgres.query('SELECT * FROM rca_records WHERE work_item_id = $1', [workItemId]);
  return result.rows[0] || null;
}

module.exports = { submitRca, getRcaForWorkItem };
