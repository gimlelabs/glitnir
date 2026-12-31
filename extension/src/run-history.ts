import type {Memento} from 'vscode';
import {odinTarget, production} from './odin';

type Reference = {id:string; origin:string; owner:string; theorem:string; at:number};

/** Local bookmarks only. Always reauthenticate and fetch evidence on resume. */
export class RunHistory {
  private readonly key:string;

  constructor(private readonly storage:Memento, file:string, private readonly development:boolean) {
    this.key = 'odin.runs.v1.' + file;
  }

  private target({id,origin}:Reference) {
    const target = odinTarget(origin === production ? id : origin + '/v1/odin/runs/' + id,this.development);
    if (target.origin !== origin || target.id !== id) throw new Error('Invalid run reference.');
    return target;
  }

  private entries() {
    const rows = this.storage.get<Reference[]>(this.key,[]);
    if (!Array.isArray(rows)) return [];
    return rows.slice(0,20).filter(row=>{
      try {
        this.target(row);
        return typeof row.owner === 'string' && !!row.owner && typeof row.theorem === 'string' && Number.isFinite(row.at);
      } catch { return false; }
    });
  }

  get available() { return this.entries().length > 0; }

  list(origin:string,owner:string) {
    return this.entries().filter(row=>row.origin === origin && row.owner === owner).map(({id,theorem,at})=>({id,theorem,at}));
  }

  resolve(id:unknown, origin:string, owner:string) {
    const entry = this.entries().find(row=>row.id === id);
    if (!entry || origin !== entry.origin || owner !== entry.owner) throw new Error('Run unavailable for this account.');
    return this.target(entry);
  }

  async remember({id,origin,owner,theorem}:Omit<Reference,'at'>) {
    const entry = {id,origin,owner,theorem,at:Date.now()};
    this.target(entry);
    await this.storage.update(this.key,[entry,...this.entries().filter(row=>row.id !== id)].slice(0,20));
  }

  async forget(id:unknown,origin:string,owner:string) {
    this.resolve(id,origin,owner);
    await this.storage.update(this.key,this.entries().filter(row=>row.id !== id));
    return this.list(origin,owner);
  }
}
