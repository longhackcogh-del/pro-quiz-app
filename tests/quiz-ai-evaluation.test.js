const {test}=require('node:test'),assert=require('node:assert/strict');
test('Frozen independent evaluation reports extraction metrics across DOCX, text PDF and TXT',async()=>{
  const report=await require('../scripts/evaluate-quiz-ai').evaluateAll();assert.equal(report.realApiRequests,0);assert.equal(report.rows.length,15);
  for(const row of report.rows){assert.equal(row.detectedQuestions,row.expectedQuestions,row.group);assert.equal(row.textPreservation,1,row.group);assert.ok(row.mismatches.every(m=>row.format==='pdf'&&m.kind==='prompt_text_difference'),row.group);assert.equal(row.formatFalsePositiveCount,0,row.group);}
});
