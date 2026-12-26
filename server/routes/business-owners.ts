import type { Express, Request, Response } from 'express';
import { adminAuth, jwtAuth } from '../middleware/jwt-auth.js';
import { getDB, recordStandardOperation } from '../services/standard-store.js';
import { getUserById, listUsers } from '../services/users.js';
import { registerDrawingPending } from '../services/notifications.js';
import { createOwners, type DrawingRef } from '../services/business-owners.ts';
import { createOwnerReminders } from '../services/owner-reminders.ts';
import type { createSampleStore } from '../services/samples.ts';
import type { OwnerRole } from '../../src/types/businessOwners.ts';

export function registerBusinessOwners(app:Express,samples:ReturnType<typeof createSampleStore>,missing:()=>DrawingRef[]) {
  const owners=createOwners(samples,getDB(),listUsers,missing,recordStandardOperation);
  const worker=createOwnerReminders(owners,getUserById,missing);
  registerDrawingPending(worker.pending);
  const path='/api/business-owners';
  function handle(req:Request,res:Response) {
    res.set('Cache-Control','private, no-store');
    try {
      const actor=getUserById((req as Request & {user:{id:string}}).user.id);
      if (actor?.role!=='admin'||actor.status!=='active') return res.status(403).json({error:'仅管理员可交接'});
      const data=req.method==='POST'?owners.transfer(actor,req.body):
        owners.preview(String(req.query.role) as OwnerRole,typeof req.query.from==='string'?req.query.from:undefined);
      res.json({ok:true,data});
    } catch(error) {
      if(error instanceof Error && 'status' in error && typeof error.status==='number') return res.status(error.status).json({error:error.message});
      res.status(500).json({error:'交接处理失败，请刷新核对'});
    }
  }
  app.get(path,jwtAuth,adminAuth,handle);
  app.post(path,jwtAuth,adminAuth,handle);
  return worker;
}
