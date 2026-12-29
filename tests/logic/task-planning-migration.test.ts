// @vitest-environment node
import {createTestDatabase} from '@nocobase/app-testing/server';
import {expect,it} from 'vitest';
import migration from '../../database/main/migrations/202612160001_crm_task_planning.js';
import {viewConditions} from '../../server/providers/crm/view-filters.js';

it('retains existing tasks through planning fields and rollback',async()=>{
 const test=await createTestDatabase();
 try{
 const builder=test.database.builder(), query=test.database.query();
 const context={builder,query,connection:test.database.connection()} as never;
 await builder.createCollection('crmTasks',c=>{c.string('id',{length:36,nullable:false});c.primary('id')});
 await query.insertInto('crmTasks').values({id:'a'}).execute();
 const read=()=>query.selectFrom('crmTasks').selectAll().executeTakeFirst();
 await migration.up(context);
 expect(await read()).toEqual({id:'a',priority:null,followUp:null});
 await query.updateTable('crmTasks').set({priority:'p1',followUp:'revisit'}).where('id','=','a').execute();
 expect(await read()).toEqual({id:'a',priority:'p1',followUp:'revisit'});
 await migration.down(context);
 expect(await read()).toEqual({id:'a'});
 }finally{await test.destroy()}
});
it('requires both planning fields to be readable',()=>{
 const values={priority:'p1',followUp:'revisit'};
 expect(viewConditions('tasks',values,['priority'])).toBeNull();
 expect(viewConditions('tasks',values,['priority','followUp'])).toEqual([['priority','=','p1'],['followUp','=','revisit']]);
});
