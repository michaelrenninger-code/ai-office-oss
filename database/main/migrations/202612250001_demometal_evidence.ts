import {defineMigration,type MigrationDefinition} from '@nocobase/db';
const migration:MigrationDefinition=defineMigration({
 name:'202612250001_demometal_evidence',
 async up({builder}){
 await builder.createCollection('officeNextEvidence',c=>{
 for(const k of ['id','mandateId','domain','companyId','contactId','otherCompanyId','otherContactId','nativeId','sheet','sourceKey','mailKey','taskKey','caseKey','trackingKey','eventKey']) c.string(k,{length:128}).notNull();
 c.primary('id');
 for(const k of ['domain','companyId','contactId','nativeId','sourceKey','mailKey','taskKey','caseKey','trackingKey','eventKey'])c.index(k);
 c.text('payload').notNull();
 });
 },
 async down(){throw new Error('Restore the verified pre-import snapshot to retain source history.')}
});
export default migration;
