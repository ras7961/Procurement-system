/* eslint-disable -- manual browser smoke script, not part of the vitest suite */
const {MongoClient}=require('mongodb');
(async()=>{const c=await MongoClient.connect(process.env.MONGODB_URI);const d=c.db('stage10_smoke');
const role=async n=>(await d.collection('roles').findOne({roleName:n}))._id;
await d.collection('users').updateOne({email:'admin@smoke.test'},{$set:{roleId:await role('Administrator'),status:'Active'}});
await d.collection('users').updateOne({email:'broker@smoke.test'},{$set:{roleId:await role('Procurement Broker'),status:'Active'}});
await d.collection('users').updateOne({email:'supplier@smoke.test'},{$set:{status:'Active'}});
console.log('fixtures ok');await c.close();})();
