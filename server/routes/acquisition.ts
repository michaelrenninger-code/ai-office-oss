import {registerProjects} from './acquisition-projects.js';
import {projectScope} from '../providers/crm/acquisition-projects.js';
import {originalAccount,correspondenceStep} from '../providers/crm/acquisition-mail-access.js';
import {hasCode} from '../providers/crm/acquisition-reports.js';
import {CRM_ERROR_DOMAIN} from './errors.js';
import {registerNext} from './next.js';
import type {Application} from '@nocobase/app-server/application';
import {ApiError,apiValidator,describeRoute,dataResponse,apiErrorResponses} from '@nocobase/app-server/router';
import type {Hono} from 'hono';
import {z} from 'zod';
import {bodyLimit} from 'hono/body-limit';
import {crmToken} from '../providers/crm/index.js';
import {acquisitionView,acquisitionTimeline,companyAcquisition,importAcquisition,seedSampleAcquisition,importInput,viewInput} from '../providers/crm/acquisition.js';
import {agentReadOptOut,type CrmEnv} from './context.js';
export function registerAcquisitionRoutes(app:Application,router:Hono<CrmEnv>){
  const service=app.container.resolve(crmToken);
  registerNext(router,service);
  registerProjects(router,service);
  router.get('/workspace/acquisition',describeRoute({tags:['Workspace'],summary:'Read research potential within the signed-in operator mandate',operationId:'readAcquisition',...agentReadOptOut('Private operator research and personal evidence.'),responses:{'200':dataResponse(z.unknown(),'Research cohort.'),...apiErrorResponses}}),apiValidator('query',viewInput),async c=>{
    c.header('Cache-Control', 'private, no-store');
    const v=c.req.valid('query');
    const actor=c.get('actor');
    const scope=await projectScope(service,actor,v);
    const slug=scope?.mandate??v.mandate;
    if(v.timeline){
      if(scope===null||scope&&!scope.events.length)return c.json({data:[]});
      const all=await acquisitionTimeline(service,actor,v.timeline==='original'&&!scope?undefined:slug,v.companyId,v.contactId,!!scope,undefined,scope?.mailAccounts);
      const events=scope?all.filter(e=>scope.events.includes(e.id)&&e.companyId&&scope.companies.includes(e.companyId)&&e.people.every(x=>(!x.contactId||scope.contacts.includes(x.contactId))&&(!x.companyId||scope.companies.includes(x.companyId)))):all;
      if(v.timeline==='original'){
        const rows=events.filter(e=>e.id===v.eventId&&originalAccount(e));
        return c.json({data:rows.length===1?rows:[]});
      }
      if(v.timeline==='1')return c.json({data:events});
      return c.json({data:events.filter(e=>/^[a-f0-9]{16}$/.test(e.gmailId)).map(e=>({originalAvailable:Boolean(originalAccount(e)),step:correspondenceStep(e),gmailId:e.gmailId,companyId:e.companyId,companyName:e.companyName,id:e.id,contacts:e.people.filter(p=>p.contactId&&['AN','VON','CC','AUTOMATIK'].includes(p.role)&&(!p.companyId||p.companyId===e.companyId)).map(p=>({id:p.contactId,name:p.name})),bounce:hasCode(e,'BOUNCE'),away:hasCode(e,'AWAY')||e.kind==='Abwesenheit'}))});
    }
    if(v.companyId){
      if(scope===null||scope&&!scope.companies.includes(v.companyId))return c.json({data:[]});
      return c.json({data:await companyAcquisition(service,actor,v.companyId,slug,scope)});
    }
    if(scope===null||scope?.mandate==='')return c.json({data:{mandates:[],active:'',rows:[],opportunities:[],importEnabled:false,nativeInventory:false,privateArchive:false,sample:false,contactsKnown:false,pipelineKnown:false}});
    const data=await acquisitionView(service,actor,slug,scope);
    if(scope!==undefined){data.privateArchive=false;data.importEnabled=false;data.sample=false;}
    return c.json({data:scope?{...data,projectTasks:scope.projectTasks,projectReports:scope.projectReports}:data});
  });
  router.post('/workspace/acquisition/import',describeRoute({tags:['Workspace'],summary:'Preview or explicitly commit research evidence in an isolated mandate',operationId:'importAcquisition',responses:{'200':dataResponse(z.unknown(),'Import validation.'),...apiErrorResponses}}),bodyLimit({maxSize:20*1024*1024}),apiValidator('json',importInput),async c=>{
    const v = c.req.valid('json');
    const key = c.req.header('Idempotency-Key');
    if (v.action === 'commit' && !key)
      throw new ApiError({
        status: 'INVALID_ARGUMENT',
        domain: CRM_ERROR_DOMAIN,
        reason: 'OPERATION_KEY_REQUIRED',
        message: 'A confirmed import requires an Idempotency-Key.',
      });
    const data = await importAcquisition(
      service, c.get('actor'), v.action, v.bundle, v.confirmation,
      v.action === 'commit' && key
        ? { key, onReplay: () => c.header('Idempotency-Replayed', 'true') }
        : undefined,
      v.details,
    );
    return c.json({ data });
  });
  router.post('/workspace/acquisition/sample',describeRoute({tags:['Workspace'],summary:'Generate explicitly synthetic test research only',operationId:'seedSampleAcquisition',responses:{'200':dataResponse(z.unknown(),'Synthetic sample receipt.'),...apiErrorResponses}}),apiValidator('json',z.strictObject({})),async c=>c.json({data:await seedSampleAcquisition(service,c.get('actor'))}));

}
