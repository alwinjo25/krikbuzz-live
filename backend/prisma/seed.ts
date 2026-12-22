import { PrismaClient, Role, MatchStatus } from "@prisma/client";
import bcrypt from "bcryptjs";
const prisma = new PrismaClient();
async function main(){
 await prisma.match.upsert({where:{id:"demo"},update:{},create:{id:"demo",teamA:"India",teamB:"Australia",status:MatchStatus.LIVE,currentInnings:1,currentSeq:0}});
 await prisma.user.upsert({where:{email:"admin@krikbuzz.live"},update:{},create:{email:"admin@krikbuzz.live",passwordHash:await bcrypt.hash("Admin@123",12),name:"Krikbuzz Admin",role:Role.ADMIN}});
 await prisma.user.upsert({where:{email:"fan@krikbuzz.live"},update:{},create:{email:"fan@krikbuzz.live",passwordHash:await bcrypt.hash("Fan@123",12),name:"Demo Fan",role:Role.FAN}});
}
main().catch(e=>{console.error(e);process.exit(1)}).finally(()=>prisma.$disconnect());
