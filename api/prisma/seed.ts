// File: prisma/seed.ts
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
    const governorates = [
        ['عمان', 'Amman'], ['إربد', 'Irbid'], ['الزرقاء', 'Zarqa'],
        ['البلقاء', 'Balqa'], ['المفرق', 'Mafraq'], ['جرش', 'Jerash'],
        ['عجلون', 'Ajloun'], ['مادبا', 'Madaba'], ['الكرك', 'Karak'],
        ['الطفيلة', 'Tafilah'], ['معان', 'Maan'], ['العقبة', 'Aqaba'],
    ];
    for (const [nameAr, nameEn] of governorates) {
        await prisma.governorate.upsert({
            where: { id: nameEn },
            update: {},
            create: { nameAr, nameEn },
        }).catch(async () => {
            const exists = await prisma.governorate.findFirst({ where: { nameEn } });
            if (!exists) await prisma.governorate.create({ data: { nameAr, nameEn } });
        });
    }

    const roles = [
        ['customer', 'عميل'], ['tourism_office', 'مكتب سياحة'],
        ['delegate', 'مندوب'], ['merchant', 'تاجر'],
        ['farm_owner', 'صاحب مزرعة'], ['admin', 'أدمن'],
    ];
    for (const [code, nameAr] of roles) {
        await prisma.role.upsert({
            where: { code }, update: { nameAr }, create: { code, nameAr },
        });
    }

    const plans = [
        ['basic', 'الأساسية', null, 0],
        ['pro_farm', 'احترافية مزرعة', 'farm', 15],
        ['pro_market', 'احترافية متجر', 'market', 15],
        ['pro_tourism', 'احترافية مكتب سياحة', 'tourism', 29],
    ] as const;
    for (const [code, nameAr, section, monthlyPrice] of plans) {
        await prisma.subscriptionPlan.upsert({
            where: { code },
            update: { nameAr, section, monthlyPrice },
            create: { code, nameAr, section, monthlyPrice },
        });
    }

    const rates = [
        ['tourism', 'basic', 10], ['tourism', 'pro', 8],
        ['farm', 'basic', 7], ['farm', 'pro', 5],
        ['market', 'basic', 7], ['market', 'pro', 5],
    ] as const;
    for (const [section, plan, percent] of rates) {
        await prisma.commissionRate.upsert({
            where: { section_plan: { section, plan } },
            update: { percent },
            create: { section, plan, percent },
        });
    }

    console.log('Seed done');
}

main().finally(() => prisma.$disconnect());
