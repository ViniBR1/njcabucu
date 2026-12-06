


// ============================================
// ===== NJ CABUÇU - SERVIDOR COMPLETO =====
// ============================================

require('dotenv').config();
console.log('🚀 Iniciando NJ Cabuçu...');

const express = require('express');
const cors = require('cors');
const { neon } = require('@neondatabase/serverless');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { MercadoPagoConfig, Payment } = require('mercadopago');
const nodemailer = require('nodemailer');

// ============================================
// ===== WEB PUSH (notificações PWA) =====
// ============================================
let webpush = null;
try {
    webpush = require('web-push');
    // VAPID keys - geradas uma vez. Substitua por env vars se quiser gerar outras.
    const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || 'BP19kizwimK4dA4cqkh4tEjLBqiL9KkEp-PmpeEJ41vlRqlqOt3ZTnJ_Hb22LmtBlrrhMZGGcnBnvDa-tGiZQSA';
    const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || 'MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgcTtoD8prBKmqgKrFX3e01WjvnQ7cwhqs7F3Qj5rbfX-hRANCAAT9fZIs8IpiuHQOHKpIeLRIywaoi_SpBKfj5qXhCeNb5Uapajrd2U5yfx29ti5rQZa64TGRhnJwZ7w2vrRomUEg';

    webpush.setVapidDetails(
        'mailto:contato@igrejanjcabucu.com',
        VAPID_PUBLIC_KEY,
        VAPID_PRIVATE_KEY
    );
    console.log('✅ Web Push configurado');
} catch (e) {
    console.log('⚠️ web-push não instalado. Notificações push desativadas. Rode: npm install web-push');
}

// Função helper: envia notificação push para UM usuário específico
async function enviarPushParaUsuario(userId, titulo, corpo, dadosExtra = {}) {
    if (!webpush) {
        console.log('⚠️ web-push não configurado - pulando notificação');
        return { enviados: 0, motivo: 'web-push_nao_instalado' };
    }
    try {
        const subs = await sql`SELECT * FROM push_subscriptions WHERE user_id = ${userId}`;
        if (!subs.length) return { enviados: 0, motivo: 'sem_inscricao' };

        const payload = JSON.stringify({
            title: titulo,
            body: corpo,
            icon: '/icons/icon-192x192.png',
            badge: '/icons/icon-72x72.png',
            data: dadosExtra
        });

        let enviados = 0;
        for (const sub of subs) {
            try {
                const subscription = {
                    endpoint: sub.endpoint,
                    keys: { p256dh: sub.p256dh, auth: sub.auth }
                };
                await webpush.sendNotification(subscription, payload);
                enviados++;
            } catch (err) {
                // Se a subscription expirou ou foi removida, apaga do banco
                if (err.statusCode === 404 || err.statusCode === 410) {
                    await sql`DELETE FROM push_subscriptions WHERE id = ${sub.id}`;
                }
            }
        }
        return { enviados };
    } catch (e) {
        console.error('❌ Erro enviarPushParaUsuario:', e.message);
        return { enviados: 0, erro: e.message };
    }
}

// Função helper: envia notificação para TODOS com uma role específica (ex: pastor)
async function enviarPushParaRole(role, titulo, corpo, dadosExtra = {}) {
    if (!webpush) return { enviados: 0 };
    try {
        const users = await sql`SELECT id FROM users WHERE role = ${role}`;
        let total = 0;
        for (const u of users) {
            const r = await enviarPushParaUsuario(u.id, titulo, corpo, dadosExtra);
            total += r.enviados || 0;
        }
        return { enviados: total };
    } catch (e) {
        console.error('❌ Erro enviarPushParaRole:', e.message);
        return { enviados: 0 };
    }
}

// Função helper: envia notificação para todos os LÍDERES de um departamento
async function enviarPushParaLideresDepartamento(departmentId, titulo, corpo, dadosExtra = {}) {
    if (!webpush) return { enviados: 0 };
    try {
        const leaders = await sql`
            SELECT u.id FROM users u
            JOIN department_members dm ON u.id = dm.user_id
            WHERE dm.department_id = ${departmentId} AND (dm.role = 'lider' OR u.is_leader = true)
        `;
        let total = 0;
        for (const l of leaders) {
            const r = await enviarPushParaUsuario(l.id, titulo, corpo, dadosExtra);
            total += r.enviados || 0;
        }
        return { enviados: total };
    } catch (e) {
        console.error('❌ Erro enviarPushParaLideres:', e.message);
        return { enviados: 0 };
    }
}

// ============================================
// ===== CONEXÃO NEON =====
// ============================================
if (!process.env.DATABASE_URL) {
    console.error('❌ DATABASE_URL não encontrada!');
    process.exit(1);
}
const sql = neon(process.env.DATABASE_URL);
console.log('✅ Conectado ao Neon Database');

// ============================================
// ===== MERCADO PAGO =====
// ============================================
let PaymentService = null;
try {
    if (process.env.MP_ACCESS_TOKEN) {
        const client = new MercadoPagoConfig({
            accessToken: process.env.MP_ACCESS_TOKEN,
            options: { timeout: 30000 }
        });
        PaymentService = new Payment(client);
        console.log('✅ Mercado Pago configurado');
    }
} catch (error) {
    console.log('⚠️ Erro MP:', error.message);
}

// ============================================
// ===== EMAIL (NODEMAILER) =====
// ============================================
let transporter = null;
try {
    if (process.env.EMAIL_USER && process.env.EMAIL_PASS) {
        transporter = nodemailer.createTransport({
            host: 'smtp.gmail.com',
            port: 465,
            secure: true,
            auth: {
                user: process.env.EMAIL_USER,
                pass: process.env.EMAIL_PASS
            },
            tls: { rejectUnauthorized: false }
        });
        transporter.verify((error, success) => {
            if (error) {
                console.error('❌ Erro ao conectar email:', error.message);
            } else {
                console.log('✅ Email configurado e verificado!');
            }
        });
    } else {
        console.log('⚠️ Credenciais de email não configuradas');
    }
} catch (error) {
    console.log('⚠️ Erro email:', error.message);
}

// ============================================
// ===== FUNÇÕES DE EMAIL =====
// ============================================
async function enviarEmailDizimoOferta(dados) {
    console.log('📧 Enviando email de dízimo/oferta para:', dados.email);

    if (!transporter) {
        console.log('⚠️ Email não configurado');
        return false;
    }

    const { email, nome, tipo, valor, data, paymentId } = dados;

    if (!email || !email.includes('@')) {
        console.log('⚠️ Email inválido:', email);
        return false;
    }

    const tipoLabel = tipo === 'dizimo' ? 'Dízimo' : tipo === 'oferta' ? 'Oferta' : tipo === 'missoes' ? 'Missões' : tipo;
    const tipoEmoji = tipo === 'dizimo' ? '💰' : tipo === 'oferta' ? '🎁' : '🌍';

    const html = `
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="UTF-8">
        <style>
            body { font-family: 'Segoe UI', Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #333; background: #f5f7fa; }
            .container { background: #fff; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 20px rgba(0,0,0,0.08); }
            .header { background: linear-gradient(135deg, #0D47A1, #1565C0); color: #fff; padding: 30px; text-align: center; }
            .header h1 { margin: 0; font-size: 28px; }
            .header p { margin: 8px 0 0; opacity: 0.9; font-size: 14px; }
            .content { padding: 30px; }
            .value-box { background: #e8f5e9; border-radius: 12px; padding: 20px; text-align: center; margin: 20px 0; }
            .value-box .value { font-size: 36px; font-weight: 800; color: #2e7d32; }
            .value-box .label { font-size: 14px; color: #666; }
            .info-row { display: flex; justify-content: space-between; padding: 12px 0; border-bottom: 1px solid #eee; }
            .info-row:last-child { border-bottom: none; }
            .label { font-weight: 600; color: #555; }
            .value { font-weight: 500; }
            .footer { text-align: center; padding: 20px; background: #f8f9fa; font-size: 12px; color: #888; }
            .verse { font-style: italic; color: #0D47A1; text-align: center; margin: 20px 0; font-size: 14px; }
        </style>
    </head>
    <body>
        <div class="container">
            <div class="header">
                <h1>${tipoEmoji} NJ Cabuçu</h1>
                <p>Confirmação de ${tipoLabel}</p>
            </div>
            <div class="content">
                <p>Olá, <strong>${nome || 'Irmão(ã)'}</strong>!</p>
                <p>Recebemos seu ${tipoLabel.toLowerCase()} e agradecemos de coração pela sua fidelidade e generosidade.</p>
                <div class="value-box">
                    <div class="value">R$ ${parseFloat(valor || 0).toFixed(2)}</div>
                    <div class="label">Valor do ${tipoLabel}</div>
                </div>
                <div class="info-row">
                    <span class="label">Data</span>
                    <span class="value">${new Date(data).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                </div>
                <div class="info-row">
                    <span class="label">ID da Transação</span>
                    <span class="value">${paymentId || '-'}</span>
                </div>
                <div class="info-row">
                    <span class="label">Tipo</span>
                    <span class="value">${tipoLabel}</span>
                </div>
                <div class="verse">
                    "Cada um contribua segundo tiver proposto no coração, não com tristeza ou por necessidade; porque Deus ama ao que dá com alegria."<br>
                    <strong>2 Coríntios 9:7</strong>
                </div>
            </div>
            <div class="footer">
                <p>NJ Cabuçu - Igreja Nova Jerusalém</p>
                <p>Este é um email automático. Não é necessário responder.</p>
            </div>
        </div>
    </body>
    </html>
    `;

    try {
        const info = await transporter.sendMail({
            from: `"NJ Cabuçu" <${process.env.EMAIL_USER}>`,
            to: email,
            subject: `${tipoEmoji} Confirmação de ${tipoLabel} - NJ Cabuçu`,
            html: html
        });
        console.log('✅ Email enviado para:', email, 'ID:', info.messageId);
        return true;
    } catch (error) {
        console.error('❌ Erro ao enviar email:', error.message);
        return false;
    }
}

async function enviarEmailCompra(dados) {
    console.log('📧 Enviando email de compra para:', dados.email);

    if (!transporter) {
        console.log('⚠️ Email não configurado');
        return false;
    }

    const { email, nome, items, total, data, paymentId } = dados;

    if (!email || !email.includes('@')) {
        console.log('⚠️ Email inválido:', email);
        return false;
    }

    const itemsHtml = (items || []).map(item => `
        <tr>
            <td style="padding: 8px; border-bottom: 1px solid #eee;">${item.name}</td>
            <td style="padding: 8px; border-bottom: 1px solid #eee; text-align: center;">${item.quantity || 1}</td>
            <td style="padding: 8px; border-bottom: 1px solid #eee; text-align: right;">R$ ${parseFloat(item.price).toFixed(2)}</td>
        </tr>
    `).join('');

    const html = `
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="UTF-8">
        <style>
            body { font-family: 'Segoe UI', Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #333; background: #f5f7fa; }
            .container { background: #fff; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 20px rgba(0,0,0,0.08); }
            .header { background: linear-gradient(135deg, #0D47A1, #1565C0); color: #fff; padding: 30px; text-align: center; }
            .header h1 { margin: 0; font-size: 28px; }
            .header p { margin: 8px 0 0; opacity: 0.9; font-size: 14px; }
            .content { padding: 30px; }
            .value-box { background: #e8f5e9; border-radius: 12px; padding: 20px; text-align: center; margin: 20px 0; }
            .value-box .value { font-size: 36px; font-weight: 800; color: #2e7d32; }
            .value-box .label { font-size: 14px; color: #666; }
            .items-table { width: 100%; border-collapse: collapse; margin: 20px 0; }
            .items-table th { background: #f8f9fa; padding: 10px; text-align: left; font-size: 12px; color: #666; text-transform: uppercase; }
            .footer { text-align: center; padding: 20px; background: #f8f9fa; font-size: 12px; color: #888; }
        </style>
    </head>
    <body>
        <div class="container">
            <div class="header">
                <h1>🛍️ NJ Store</h1>
                <p>Confirmação de Compra</p>
            </div>
            <div class="content">
                <p>Olá, <strong>${nome || 'Cliente'}</strong>!</p>
                <p>Sua compra foi confirmada com sucesso! Obrigado por apoiar a obra de Deus.</p>
                <div class="value-box">
                    <div class="value">R$ ${parseFloat(total || 0).toFixed(2)}</div>
                    <div class="label">Total da Compra</div>
                </div>
                <h3 style="color: #0D47A1;">Itens do Pedido</h3>
                <table class="items-table">
                    <thead>
                        <tr><th>Produto</th><th style="text-align: center;">Qtd</th><th style="text-align: right;">Valor</th></tr>
                    </thead>
                    <tbody>${itemsHtml}</tbody>
                </table>
                <div class="info-row">
                    <span class="label">Data</span>
                    <span class="value">${new Date(data).toLocaleDateString('pt-BR')}</span>
                </div>
                <div class="info-row">
                    <span class="label">ID do Pedido</span>
                    <span class="value">${paymentId || '-'}</span>
                </div>
            </div>
            <div class="footer">
                <p>NJ Cabuçu - Igreja Nova Jerusalém</p>
                <p>Este é um email automático. Não é necessário responder.</p>
            </div>
        </div>
    </body>
    </html>
    `;

    try {
        const info = await transporter.sendMail({
            from: `"NJ Cabuçu" <${process.env.EMAIL_USER}>`,
            to: email,
            subject: `🛍️ Confirmação de Compra - NJ Store`,
            html: html
        });
        console.log('✅ Email de compra enviado para:', email, 'ID:', info.messageId);
        return true;
    } catch (error) {
        console.error('❌ Erro ao enviar email:', error.message);
        return false;
    }
}

// ============================================
// ===== EMAIL DE ESCALA (equipe do dia) =====
// ============================================
// Envia email para todos os escalados (líder, ministro, músicos) com detalhes da escala.
async function enviarEmailEscalaEquipe(dados) {
    if (!transporter) {
        console.log('⚠️ Email não configurado - escala não enviada por email');
        return { enviados: 0, falhas: 0, motivo: 'email_nao_configurado' };
    }

    const { membros, escala, departamento, leaderName } = dados;

    if (!membros || membros.length === 0) {
        console.log('⚠️ Nenhum membro para enviar email de escala');
        return { enviados: 0, falhas: 0, motivo: 'sem_membros' };
    }

    const eventDate = new Date(escala.event_date);
    const dataFormatada = eventDate.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const horaFormatada = eventDate.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

    const songsList = Array.isArray(escala.songs) ? escala.songs :
                      (typeof escala.songs === 'string' ? (() => { try { return JSON.parse(escala.songs); } catch { return []; } })() : []);

    const paletteColors = escala.palette ? String(escala.palette).split(',').map(c => c.trim()).filter(Boolean) : [];

    // Monta a lista de equipe (todos os escalados)
    const equipeList = [];
    if (leaderName) equipeList.push({ nome: leaderName, papel: '👑 Líder' });
    if (escala.minister_name) equipeList.push({ nome: escala.minister_name, papel: '🎤 Ministro' });

    // Buscar nomes dos músicos
    const musicianIds = Array.isArray(escala.musician_ids) ? escala.musician_ids :
                        (typeof escala.musician_ids === 'string' ? (() => { try { return JSON.parse(escala.musician_ids); } catch { return []; } })() : []);

    for (const mid of musicianIds) {
        const m = membros.find(mu => mu.id === mid);
        if (m) equipeList.push({ nome: m.name, papel: '🎸 Músico', email: m.email });
    }

    // Envia email para cada membro escalado (líder, ministro, músicos)
    let enviados = 0, falhas = 0;
    const emailsEnviados = new Set();

    for (const membro of membros) {
        const email = membro.email;
        if (!email || !email.includes('@')) continue;
        if (emailsEnviados.has(email)) continue;
        emailsEnviados.add(email);

        // Determinar o papel deste membro na escala
        let papel = 'Equipe';
        if (escala.leader_id === membro.id) papel = '👑 Líder';
        else if (escala.minister_id === membro.id) papel = '🎤 Ministro';
        else if (musicianIds.includes(membro.id)) papel = '🎸 Músico';

        const html = `
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="UTF-8">
            <style>
                body { font-family: 'Segoe UI', Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #333; background: #f5f7fa; }
                .container { background: #fff; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 20px rgba(0,0,0,0.08); }
                .header { background: linear-gradient(135deg, #0D47A1, #1565C0); color: #fff; padding: 30px; text-align: center; }
                .header h1 { margin: 0; font-size: 24px; }
                .header p { margin: 8px 0 0; opacity: 0.9; font-size: 13px; }
                .content { padding: 30px; }
                .role-box { background: #E8F0FE; border-radius: 12px; padding: 16px; text-align: center; margin: 20px 0; border: 1px solid rgba(13,71,161,0.15); }
                .role-box .role { font-size: 28px; font-weight: 800; color: #0D47A1; }
                .role-box .label { font-size: 12px; color: #666; }
                .info-row { display: flex; justify-content: space-between; padding: 12px 0; border-bottom: 1px solid #eee; }
                .info-row:last-child { border-bottom: none; }
                .info-row .label { font-weight: 600; color: #555; }
                .info-row .value { font-weight: 500; }
                .section-title { font-size: 14px; font-weight: 700; color: #0D47A1; margin: 20px 0 10px; padding-bottom: 8px; border-bottom: 2px solid #E8F0FE; }
                .songs-list { list-style: none; padding: 0; margin: 0; }
                .songs-list li { background: #f8fafc; padding: 10px 14px; border-radius: 8px; margin-bottom: 6px; font-size: 14px; border-left: 3px solid #0D47A1; }
                .team-list { list-style: none; padding: 0; margin: 0; }
                .team-list li { padding: 8px 14px; margin-bottom: 4px; font-size: 14px; background: #f8fafc; border-radius: 6px; }
                .palette { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
                .palette .color { width: 24px; height: 24px; border-radius: 50%; border: 2px solid #ddd; display: inline-block; }
                .rehearsal-badge { background: #dcfce7; color: #166534; padding: 6px 14px; border-radius: 50px; font-size: 12px; font-weight: 700; display: inline-block; margin-top: 8px; }
                .footer { text-align: center; padding: 20px; background: #f8f9fa; font-size: 12px; color: #888; }
                .verse { font-style: italic; color: #0D47A1; text-align: center; margin: 20px 0; font-size: 13px; padding: 14px; background: #E8F0FE; border-radius: 10px; }
            </style>
        </head>
        <body>
            <div class="container">
                <div class="header">
                    <h1>🎵 Escala de Louvor</h1>
                    <p>${departamento || 'Departamento'} - NJ Cabuçu</p>
                </div>
                <div class="content">
                    <p>Olá, <strong>${membro.name}</strong>!</p>
                    <p>Você foi escalado para o próximo culto. Confira os detalhes abaixo:</p>

                    <div class="role-box">
                        <div class="role">${papel}</div>
                        <div class="label">Sua função nesta escala</div>
                    </div>

                    <div class="info-row">
                        <span class="label">📅 Data</span>
                        <span class="value">${dataFormatada}</span>
                    </div>
                    <div class="info-row">
                        <span class="label">🕐 Hora</span>
                        <span class="value">${horaFormatada}</span>
                    </div>
                    ${leaderName ? `
                    <div class="info-row">
                        <span class="label">👑 Líder</span>
                        <span class="value">${leaderName}</span>
                    </div>` : ''}
                    ${escala.minister_name ? `
                    <div class="info-row">
                        <span class="label">🎤 Ministro</span>
                        <span class="value">${escala.minister_name}</span>
                    </div>` : ''}
                    ${escala.rehearsal ? '<div class="rehearsal-badge">🎤 COM ENSAIO</div>' : ''}

                    ${songsList.length > 0 ? `
                    <div class="section-title">🎶 Músicas</div>
                    <ul class="songs-list">
                        ${songsList.map(s => `<li>${typeof s === 'string' ? s : (s.title || s)}</li>`).join('')}
                    </ul>` : ''}

                    ${paletteColors.length > 0 ? `
                    <div class="section-title">🎨 Paleta de Cores</div>
                    <div class="palette">
                        ${paletteColors.map(c => `<span class="color" style="background:${c};" title="${c}"></span>`).join('')}
                        <span style="font-size:13px;color:#666;align-self:center;">${escala.palette}</span>
                    </div>` : ''}

                    ${equipeList.length > 0 ? `
                    <div class="section-title">👥 Equipe do Dia</div>
                    <ul class="team-list">
                        ${equipeList.map(e => `<li><strong>${e.papel}</strong> - ${e.nome}</li>`).join('')}
                    </ul>` : ''}

                    <div class="verse">
                        "Cantai ao Senhor um cântico novo, e o seu louvor na congregação dos santos."<br>
                        <strong>Salmos 149:1</strong>
                    </div>
                </div>
                <div class="footer">
                    <p>NJ Cabuçu - Igreja Nova Jerusalém</p>
                    <p>Este é um email automático. Em caso de dúvida, fale com o líder do departamento.</p>
                </div>
            </div>
        </body>
        </html>
        `;

        try {
            const info = await transporter.sendMail({
                from: `"NJ Cabuçu" <${process.env.EMAIL_USER}>`,
                to: email,
                subject: `🎵 Você foi escalado! ${dataFormatada.split(',')[0]} às ${horaFormatada}`,
                html: html
            });
            console.log(`✅ Email de escala enviado para ${email} (${papel})`);
            enviados++;
        } catch (error) {
            console.error(`❌ Erro ao enviar para ${email}:`, error.message);
            falhas++;
        }
    }

    console.log(`📧 Emails de escala: ${enviados} enviados, ${falhas} falhas`);
    return { enviados, falhas };
}

// ============================================
// ===== APP =====
// ============================================
const app = express();
const PORT = process.env.PORT || 3000;
const BASE_URL = process.env.PUBLIC_URL || `http://localhost:${PORT}`;

app.use(cors({
    origin: ['https://igrejanjcabucurj.vercel.app', 'http://localhost:3000', 'http://localhost:3001'],
    credentials: true
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// ============================================
// ===== MULTER =====
// ============================================
const storage = multer.memoryStorage();

const upload = multer({
    storage: storage,
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: function (req, file, cb) {
        const allowedTypes = /jpeg|jpg|png|gif|webp|pdf|svg/;
        const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
        const mimetype = allowedTypes.test(file.mimetype) || file.mimetype === 'image/svg+xml';
        if (mimetype && extname) return cb(null, true);
        cb(new Error('Apenas imagens e PDFs são permitidos!'));
    }
});

const uploadFields = upload.fields([
    { name: 'image', maxCount: 1 },
    { name: 'file', maxCount: 1 }
]);

// ============================================
// ===== ROTAS PWA =====
// ============================================
app.get('/manifest.json', (req, res) => {
    // ===== Servido ESTÁTICAMENTE do arquivo public/manifest.json =====
    // NÃO substitui ícones dinamicamente pela logo do banco.
    // O Chrome SÓ reconhece o PWA como "instalável" quando os ícones são
    // URLs HTTPS apontando para arquivos PNG fixos (192px e 512px).
    // Logo em base64 (data URL) quebra a instalabilidade — vira só atalho.
    const filePath = path.join(__dirname, 'public', 'manifest.json');
    if (fs.existsSync(filePath)) {
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        return res.sendFile(filePath);
    }
    res.status(404).json({ error: 'manifest.json não encontrado' });
});

app.get('/sw.js', (req, res) => {
    // Tenta servir do arquivo public/sw.js primeiro
    const filePath = path.join(__dirname, 'public', 'sw.js');
    if (fs.existsSync(filePath)) {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Service-Worker-Allowed', '/');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        return res.sendFile(filePath);
    }

    // Fallback: SW embutido no código (garante que sempre funciona)
    const swCode = `
// Service Worker NJ Cabuçu - INLINE (garante funcionamento)
const CACHE_NAME = 'nj-cabucu-v3';
const URLS_CACHE = ['/', '/index.html', '/manifest.json'];

self.addEventListener('install', (e) => {
    self.skipWaiting();
    e.waitUntil(caches.open(CACHE_NAME).then(c => c.addAll(URLS_CACHE).catch(() => {}));
});

self.addEventListener('activate', (e) => {
    e.waitUntil(
        caches.keys().then(names => Promise.all(names.filter(n => n !== CACHE_NAME).map(n => caches.delete(n))))
        .then(() => self.clients.claim())
    );
});

// Recebe SKIP_WAITING do frontend (força atualização)
self.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

// FETCH handler - ESSSENCIAL para o Chrome considerar como PWA válido
self.addEventListener('fetch', (e) => {
    if (e.request.method !== 'GET') return;
    const url = new URL(e.request.url);
    if (url.pathname.startsWith('/api/')) return;
    e.respondWith(
        caches.match(e.request).then(cached => {
            return cached || fetch(e.request).then(resp => {
                if (resp.ok && resp.type === 'basic') {
                    const clone = resp.clone();
                    caches.open(CACHE_NAME).then(c => c.put(e.request, clone).catch(() => {}));
                }
                return resp;
            }).catch(() => cached);
        })
    );
});

// PUSH notifications
self.addEventListener('push', (e) => {
    let data = { title: 'NJ Cabuçu', body: 'Nova notificação' };
    try { if (e.data) data = JSON.parse(e.data.text()); } catch(err) { if (e.data) data.body = e.data.text(); }
    e.waitUntil(
        self.registration.showNotification(data.title || 'NJ Cabuçu', {
            body: data.body || '',
            icon: data.icon || '/icons/icon-192x192.png',
            badge: data.badge || '/icons/icon-72x72.png',
            vibrate: [100, 50, 100],
            data: data.data || {},
            tag: 'nj-cabucu-push',
            renotify: true
        })
    );
});

// Notification click
self.addEventListener('notificationclick', (e) => {
    e.notification.close();
    const targetUrl = (e.notification.data && e.notification.data.url) ? e.notification.data.url : '/';
    e.waitUntil(
        clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
            for (const client of clientList) {
                if ('focus' in client) return client.focus();
            }
            if (clients.openWindow) return clients.openWindow(targetUrl);
        })
    );
});
`;
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Service-Worker-Allowed', '/');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.send(swCode);
});

app.get('/icons/:file', (req, res) => {
    const filePath = path.join(__dirname, 'public', 'icons', req.params.file);
    if (fs.existsSync(filePath)) {
        res.sendFile(filePath);
    } else {
        res.status(404).json({ error: 'Ícone não encontrado' });
    }
});

// ============================================
// ===== AUTENTICAÇÃO =====
// ============================================
const hashPassword = async (pwd) => await bcrypt.hash(pwd, 10);
const verifyPassword = async (pwd, hash) => await bcrypt.compare(pwd, hash);

const auth = (req, res, next) => {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Não autorizado' });
    try {
        req.user = jwt.verify(token, process.env.JWT_SECRET || 'secret');
        next();
    } catch {
        res.status(401).json({ error: 'Token inválido' });
    }
};

const pastorOnly = (req, res, next) => {
    if (req.user?.role !== 'pastor') {
        return res.status(403).json({ error: 'Apenas o pastor' });
    }
    next();
};

// ============================================
// ===== INICIALIZAR BANCO =====
// ============================================
async function initDB() {
    console.log('📝 Criando/Verificando tabelas...');

    try {
        // USERS
        await sql`CREATE TABLE IF NOT EXISTS users (
            id SERIAL PRIMARY KEY,
            name VARCHAR(100) NOT NULL,
            email VARCHAR(100) UNIQUE NOT NULL,
            password_hash VARCHAR(255) NOT NULL,
            role VARCHAR(50) DEFAULT 'colaborador',
            department_id INTEGER,
            department_name VARCHAR(100),
            first_login BOOLEAN DEFAULT true,
            phone VARCHAR(20),
            is_leader BOOLEAN DEFAULT false,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        // DEPARTMENTS
        await sql`CREATE TABLE IF NOT EXISTS departments (
            id SERIAL PRIMARY KEY,
            name VARCHAR(100) NOT NULL,
            leader_id INTEGER,
            description TEXT,
            is_active BOOLEAN DEFAULT true,
            created_by INTEGER,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        // DEPARTMENT MEMBERS
        await sql`CREATE TABLE IF NOT EXISTS department_members (
            department_id INTEGER,
            user_id INTEGER,
            role VARCHAR(50) DEFAULT 'membro',
            joined_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (department_id, user_id)
        )`;

        // STUDIES
        await sql`CREATE TABLE IF NOT EXISTS studies (
            id SERIAL PRIMARY KEY,
            title VARCHAR(200) NOT NULL,
            description TEXT,
            file_url VARCHAR(500),
            image_url VARCHAR(500),
            image_base64 TEXT,
            file_base64 TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        // PRODUCTS
        await sql`CREATE TABLE IF NOT EXISTS products (
            id SERIAL PRIMARY KEY,
            name VARCHAR(200) NOT NULL,
            description TEXT,
            price DECIMAL(10,2) NOT NULL,
            image_url VARCHAR(500),
            image_base64 TEXT,
            stock INTEGER DEFAULT 0,
            category VARCHAR(100),
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        // EVENTS
        await sql`CREATE TABLE IF NOT EXISTS events (
            id SERIAL PRIMARY KEY,
            title VARCHAR(200) NOT NULL,
            description TEXT,
            date TIMESTAMP NOT NULL,
            image_url VARCHAR(500),
            image_base64 TEXT,
            price DECIMAL(10,2) DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        // PRAYERS
        await sql`CREATE TABLE IF NOT EXISTS prayers (
            id SERIAL PRIMARY KEY,
            name VARCHAR(100),
            request TEXT NOT NULL,
            is_read BOOLEAN DEFAULT FALSE,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        // ORDERS
        await sql`CREATE TABLE IF NOT EXISTS orders (
            id SERIAL PRIMARY KEY,
            user_name VARCHAR(100),
            user_email VARCHAR(100),
            user_phone VARCHAR(20),
            items TEXT,
            total DECIMAL(10,2) NOT NULL,
            status VARCHAR(50) DEFAULT 'pending',
            payment_id VARCHAR(100),
            payment_method VARCHAR(50),
            email_sent BOOLEAN DEFAULT false,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        // ===== MIGRAÇÕES AUTOMÁTICAS para 'orders' =====
        // Garante que todas as colunas existam mesmo se a tabela foi criada antes
        // com estrutura diferente (versão antiga do sistema).
        await sql`
            DO $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
                               WHERE table_name='orders' AND column_name='user_name') THEN
                    ALTER TABLE orders ADD COLUMN user_name VARCHAR(100);
                END IF;
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
                               WHERE table_name='orders' AND column_name='user_email') THEN
                    ALTER TABLE orders ADD COLUMN user_email VARCHAR(100);
                END IF;
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
                               WHERE table_name='orders' AND column_name='user_phone') THEN
                    ALTER TABLE orders ADD COLUMN user_phone VARCHAR(20);
                END IF;
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
                               WHERE table_name='orders' AND column_name='items') THEN
                    ALTER TABLE orders ADD COLUMN items TEXT;
                END IF;
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
                               WHERE table_name='orders' AND column_name='total') THEN
                    ALTER TABLE orders ADD COLUMN total DECIMAL(10,2) NOT NULL DEFAULT 0;
                END IF;
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
                               WHERE table_name='orders' AND column_name='status') THEN
                    ALTER TABLE orders ADD COLUMN status VARCHAR(50) DEFAULT 'pending';
                END IF;
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
                               WHERE table_name='orders' AND column_name='payment_id') THEN
                    ALTER TABLE orders ADD COLUMN payment_id VARCHAR(100);
                END IF;
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
                               WHERE table_name='orders' AND column_name='payment_method') THEN
                    ALTER TABLE orders ADD COLUMN payment_method VARCHAR(50);
                END IF;
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
                               WHERE table_name='orders' AND column_name='email_sent') THEN
                    ALTER TABLE orders ADD COLUMN email_sent BOOLEAN DEFAULT false;
                END IF;
            END $$;
        `;

        // REGISTRATIONS
        await sql`CREATE TABLE IF NOT EXISTS registrations (
            id SERIAL PRIMARY KEY,
            type VARCHAR(50) NOT NULL,
            name VARCHAR(100) NOT NULL,
            email VARCHAR(100),
            phone VARCHAR(20),
            department_name VARCHAR(100),
            event_name VARCHAR(200),
            details TEXT,
            status VARCHAR(50) DEFAULT 'pending',
            amount DECIMAL(10,2) DEFAULT 0,
            is_paid BOOLEAN DEFAULT false,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        // DONATIONS
        await sql`CREATE TABLE IF NOT EXISTS donations (
            id SERIAL PRIMARY KEY,
            user_name VARCHAR(100),
            user_email VARCHAR(100),
            user_phone VARCHAR(20),
            type VARCHAR(50) NOT NULL,
            amount DECIMAL(10,2) NOT NULL,
            payment_id VARCHAR(100),
            payment_method VARCHAR(50),
            status VARCHAR(50) DEFAULT 'pending',
            email_sent BOOLEAN DEFAULT false,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        // ===== MIGRAÇÕES AUTOMÁTICAS para 'donations' =====
        await sql`
            DO $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
                               WHERE table_name='donations' AND column_name='user_name') THEN
                    ALTER TABLE donations ADD COLUMN user_name VARCHAR(100);
                END IF;
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
                               WHERE table_name='donations' AND column_name='user_email') THEN
                    ALTER TABLE donations ADD COLUMN user_email VARCHAR(100);
                END IF;
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
                               WHERE table_name='donations' AND column_name='user_phone') THEN
                    ALTER TABLE donations ADD COLUMN user_phone VARCHAR(20);
                END IF;
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
                               WHERE table_name='donations' AND column_name='payment_id') THEN
                    ALTER TABLE donations ADD COLUMN payment_id VARCHAR(100);
                END IF;
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
                               WHERE table_name='donations' AND column_name='payment_method') THEN
                    ALTER TABLE donations ADD COLUMN payment_method VARCHAR(50);
                END IF;
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
                               WHERE table_name='donations' AND column_name='status') THEN
                    ALTER TABLE donations ADD COLUMN status VARCHAR(50) DEFAULT 'pending';
                END IF;
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
                               WHERE table_name='donations' AND column_name='email_sent') THEN
                    ALTER TABLE donations ADD COLUMN email_sent BOOLEAN DEFAULT false;
                END IF;
            END $$;
        `;

        // CAROUSEL
        await sql`CREATE TABLE IF NOT EXISTS carousel_images (
            id SERIAL PRIMARY KEY,
            title VARCHAR(200),
            subtitle VARCHAR(200),
            description TEXT,
            image_url VARCHAR(500),
            image_base64 TEXT,
            link VARCHAR(500),
            order_position INTEGER DEFAULT 0,
            active BOOLEAN DEFAULT true,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        // SITE SETTINGS
        await sql`CREATE TABLE IF NOT EXISTS site_settings (
            id SERIAL PRIMARY KEY,
            key VARCHAR(100) UNIQUE NOT NULL,
            value TEXT,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        // PLANO DE LEITURA BÍBLICA
        await sql`CREATE TABLE IF NOT EXISTS bible_readers (
            id SERIAL PRIMARY KEY,
            name VARCHAR(100) NOT NULL,
            cpf VARCHAR(14) UNIQUE NOT NULL,
            plan_type VARCHAR(20) DEFAULT 'one_year',
            start_date DATE DEFAULT CURRENT_DATE,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        await sql`CREATE TABLE IF NOT EXISTS bible_reading_progress (
            id SERIAL PRIMARY KEY,
            reader_id INTEGER REFERENCES bible_readers(id) ON DELETE CASCADE,
            day_number INTEGER NOT NULL,
            completed BOOLEAN DEFAULT false,
            completed_at TIMESTAMP,
            UNIQUE(reader_id, day_number)
        )`;

        // PUSH SUBSCRIPTIONS (notificações PWA - visitantes + equipe)
        await sql`CREATE TABLE IF NOT EXISTS push_subscriptions (
            id SERIAL PRIMARY KEY,
            user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
            endpoint TEXT NOT NULL UNIQUE,
            p256dh TEXT NOT NULL,
            auth TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        // MEMBERS
        await sql`CREATE TABLE IF NOT EXISTS members (
            id SERIAL PRIMARY KEY,
            name VARCHAR(100) NOT NULL,
            email VARCHAR(100),
            phone VARCHAR(20),
            birth_date DATE,
            marital_status VARCHAR(20) DEFAULT 'solteiro',
            spouse_name VARCHAR(100),
            children TEXT,
            baptism_date DATE,
            baptism_place VARCHAR(100),
            address TEXT,
            department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
            department_name VARCHAR(100),
            is_active BOOLEAN DEFAULT true,
            joined_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            notes TEXT,
            created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        // ATTENDANCE
        await sql`CREATE TABLE IF NOT EXISTS attendance (
            id SERIAL PRIMARY KEY,
            member_id INTEGER REFERENCES members(id) ON DELETE CASCADE,
            event_date DATE NOT NULL,
            service_type VARCHAR(50) DEFAULT 'domingo',
            present BOOLEAN DEFAULT false,
            check_in_time TIMESTAMP,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(member_id, event_date, service_type)
        )`;

        // TITHES - com campos para visitantes
        await sql`CREATE TABLE IF NOT EXISTS tithes (
            id SERIAL PRIMARY KEY,
            member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
            member_name VARCHAR(100),
            visitor_email VARCHAR(100),
            visitor_phone VARCHAR(20),
            type VARCHAR(20) NOT NULL,
            amount DECIMAL(10,2) NOT NULL,
            payment_method VARCHAR(20) DEFAULT 'dinheiro',
            payment_date DATE DEFAULT CURRENT_DATE,
            description TEXT,
            received_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        // Garantir colunas visitor_email / visitor_phone
        await sql`
            DO $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
                               WHERE table_name='tithes' AND column_name='visitor_email') THEN
                    ALTER TABLE tithes ADD COLUMN visitor_email VARCHAR(100);
                END IF;
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
                               WHERE table_name='tithes' AND column_name='visitor_phone') THEN
                    ALTER TABLE tithes ADD COLUMN visitor_phone VARCHAR(20);
                END IF;
            END $$;
        `;

        // BILLS
        await sql`CREATE TABLE IF NOT EXISTS bills (
            id SERIAL PRIMARY KEY,
            description VARCHAR(200) NOT NULL,
            category VARCHAR(50) NOT NULL,
            amount DECIMAL(10,2) NOT NULL,
            due_date DATE NOT NULL,
            paid BOOLEAN DEFAULT false,
            payment_date DATE,
            payment_method VARCHAR(20),
            notes TEXT,
            created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        // BAPTISM DATES
        await sql`CREATE TABLE IF NOT EXISTS baptism_dates (
            id SERIAL PRIMARY KEY,
            date TIMESTAMP NOT NULL,
            title VARCHAR(200) DEFAULT 'Batismo',
            description TEXT,
            max_participants INTEGER DEFAULT 20,
            current_participants INTEGER DEFAULT 0,
            is_active BOOLEAN DEFAULT true,
            created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        // CÉLULAS
        await sql`CREATE TABLE IF NOT EXISTS celulas (
            id SERIAL PRIMARY KEY,
            nome VARCHAR(100) NOT NULL,
            lider_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
            endereco TEXT,
            dias_reuniao VARCHAR(100),
            horario VARCHAR(50),
            descricao TEXT,
            is_active BOOLEAN DEFAULT true,
            created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        await sql`CREATE TABLE IF NOT EXISTS celula_membros (
            id SERIAL PRIMARY KEY,
            celula_id INTEGER REFERENCES celulas(id) ON DELETE CASCADE,
            membro_id INTEGER REFERENCES members(id) ON DELETE CASCADE,
            data_entrada DATE DEFAULT CURRENT_DATE,
            is_active BOOLEAN DEFAULT true,
            UNIQUE(celula_id, membro_id)
        )`;

        await sql`CREATE TABLE IF NOT EXISTS celula_estatisticas (
            id SERIAL PRIMARY KEY,
            celula_id INTEGER REFERENCES celulas(id) ON DELETE CASCADE,
            data_registro DATE DEFAULT CURRENT_DATE,
            total_membros INTEGER DEFAULT 0,
            batizados INTEGER DEFAULT 0,
            aceitaram_jesus INTEGER DEFAULT 0,
            visitantes INTEGER DEFAULT 0,
            novo_membros INTEGER DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(celula_id, data_registro)
        )`;

        await sql`CREATE TABLE IF NOT EXISTS celula_decisoes (
            id SERIAL PRIMARY KEY,
            celula_id INTEGER REFERENCES celulas(id) ON DELETE CASCADE,
            membro_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
            tipo VARCHAR(20) NOT NULL,
            data_decisao DATE DEFAULT CURRENT_DATE,
            observacao TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        // LIVES
        await sql`CREATE TABLE IF NOT EXISTS lives (
            id SERIAL PRIMARY KEY,
            titulo VARCHAR(200) NOT NULL,
            descricao TEXT,
            status VARCHAR(20) DEFAULT 'offline',
            stream_key VARCHAR(100) UNIQUE,
            iniciada_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
            started_at TIMESTAMP,
            ended_at TIMESTAMP,
            viewers INTEGER DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        await sql`CREATE TABLE IF NOT EXISTS live_viewers (
            id SERIAL PRIMARY KEY,
            live_id INTEGER REFERENCES lives(id) ON DELETE CASCADE,
            viewer_id VARCHAR(100),
            joined_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            left_at TIMESTAMP
        )`;

        // REFLEXÕES
        await sql`CREATE TABLE IF NOT EXISTS pastor_reflections (
            id SERIAL PRIMARY KEY,
            title VARCHAR(200) NOT NULL,
            description TEXT,
            link VARCHAR(500) NOT NULL,
            created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        // MÚSICAS
        await sql`CREATE TABLE IF NOT EXISTS songs (
            id SERIAL PRIMARY KEY,
            title VARCHAR(200) NOT NULL,
            artist VARCHAR(100),
            key VARCHAR(10) DEFAULT 'C',
            lyrics TEXT,
            youtube_url VARCHAR(500),
            department_id INTEGER REFERENCES departments(id) ON DELETE CASCADE,
            created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        // ESCALAS
        await sql`CREATE TABLE IF NOT EXISTS worship_scales (
            id SERIAL PRIMARY KEY,
            department_id INTEGER REFERENCES departments(id) ON DELETE CASCADE,
            event_date TIMESTAMP NOT NULL,
            leader_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
            minister_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
            songs jsonb DEFAULT '[]'::jsonb,
            song_ids jsonb DEFAULT '[]'::jsonb,
            palette VARCHAR(200),
            rehearsal BOOLEAN DEFAULT false,
            musician_ids jsonb DEFAULT '[]'::jsonb,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        // DISPONIBILIDADE
        await sql`CREATE TABLE IF NOT EXISTS availability (
            id SERIAL PRIMARY KEY,
            user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
            date DATE NOT NULL,
            department_id INTEGER REFERENCES departments(id) ON DELETE CASCADE,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(user_id, date)
        )`;

        // TRELLO (Kanban)
        await sql`CREATE TABLE IF NOT EXISTS trello_cards (
            id SERIAL PRIMARY KEY,
            title VARCHAR(200) NOT NULL,
            description TEXT,
            status VARCHAR(20) DEFAULT 'todo',
            priority VARCHAR(10) DEFAULT 'medium',
            due_date DATE,
            position INTEGER DEFAULT 0,
            created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`;

        console.log('✅ Todas as tabelas verificadas/criadas');

        const existing = await sql`SELECT * FROM users WHERE email = 'pastor@njcabucu.com'`;
        if (existing.length === 0) {
            const hash = await hashPassword('admin123');
            await sql`
                INSERT INTO users (name, email, password_hash, role, department_name, first_login, is_leader)
                VALUES ('Pastor', 'pastor@njcabucu.com', ${hash}, 'pastor', 'Administração', false, true)
            `;
            console.log('✅ Pastor criado: pastor@njcabucu.com / admin123');
        }

        console.log('🎉 Sistema pronto!');
    } catch (error) {
        console.error('❌ Erro:', error.message);
    }
}

initDB();

// ============================================
// ===== AUTENTICAÇÃO =====
// ============================================

app.post('/api/login', async (req, res) => {
    try {
        const { email, password } = req.body;
        const users = await sql`SELECT * FROM users WHERE email = ${email}`;
        if (users.length === 0) return res.status(401).json({ error: 'Usuário não encontrado' });

        const user = users[0];
        const valid = await verifyPassword(password, user.password_hash);
        if (!valid) return res.status(401).json({ error: 'Senha incorreta' });

        const token = jwt.sign(
            { id: user.id, email: user.email, role: user.role, is_leader: user.is_leader },
            process.env.JWT_SECRET || 'secret',
            { expiresIn: '7d' }
        );

        res.json({
            token,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role,
                department_id: user.department_id,
                department_name: user.department_name,
                first_login: user.first_login || false,
                phone: user.phone || '',
                is_leader: user.is_leader || false
            }
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/change-password', async (req, res) => {
    try {
        const { email, currentPassword, newPassword } = req.body;
        const users = await sql`SELECT * FROM users WHERE email = ${email}`;
        if (users.length === 0) return res.status(404).json({ error: 'Usuário não encontrado' });

        const user = users[0];
        if (!user.first_login && currentPassword) {
            const valid = await verifyPassword(currentPassword, user.password_hash);
            if (!valid) return res.status(401).json({ error: 'Senha atual incorreta' });
        }

        const hash = await hashPassword(newPassword);
        await sql`UPDATE users SET password_hash = ${hash}, first_login = false WHERE id = ${user.id}`;
        res.json({ message: 'Senha alterada com sucesso!' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== USUÁRIOS =====
// ============================================

app.get('/api/users', auth, async (req, res) => {
    try {
        let users;
        if (req.user.role === 'pastor') {
            users = await sql`
                SELECT id, name, email, role, department_id, department_name, phone, first_login, is_leader, created_at
                FROM users ORDER BY name
            `;
        } else {
            const deptId = req.user.department_id;
            if (!deptId) return res.json([]);
            users = await sql`
                SELECT id, name, email, role, department_id, department_name, phone, first_login, is_leader, created_at
                FROM users WHERE department_id = ${deptId}
                ORDER BY name
            `;
        }
        res.json(users);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/users/all', auth, async (req, res) => {
    try {
        const users = await sql`
            SELECT id, name, email, role, department_id, department_name, phone, first_login, is_leader, created_at
            FROM users ORDER BY name
        `;
        res.json(users);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/users', auth, pastorOnly, async (req, res) => {
    try {
        const { name, email, password, role, department_name, phone, is_leader, department_id } = req.body;

        const existing = await sql`SELECT * FROM users WHERE email = ${email}`;
        if (existing.length > 0) {
            return res.status(400).json({ error: 'Usuário já existe' });
        }

        const hash = await hashPassword(password || '123456');

        let deptId = department_id || null;
        let deptName = department_name || null;

        if (deptId) {
            const dept = await sql`SELECT name FROM departments WHERE id = ${deptId}`;
            if (dept.length > 0) deptName = dept[0].name;
        }

        const result = await sql`
            INSERT INTO users (name, email, password_hash, role, department_id, department_name, phone, first_login, is_leader)
            VALUES (${name}, ${email}, ${hash}, ${role || 'colaborador'}, ${deptId}, ${deptName}, ${phone || ''}, true, ${is_leader || false})
            RETURNING id, name, email, role, department_id, department_name, is_leader
        `;

        if (deptId) {
            const memberRole = is_leader ? 'lider' : 'membro';
            await sql`
                INSERT INTO department_members (department_id, user_id, role)
                VALUES (${deptId}, ${result[0].id}, ${memberRole})
                ON CONFLICT (department_id, user_id) DO UPDATE SET role = ${memberRole}
            `;
            if (is_leader) {
                await sql`UPDATE departments SET leader_id = ${result[0].id} WHERE id = ${deptId}`;
            }
        }

        res.status(201).json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/users/:id', auth, pastorOnly, async (req, res) => {
    try {
        await sql`DELETE FROM users WHERE id = ${req.params.id}`;
        res.json({ message: 'Usuário removido' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/reset-password', auth, pastorOnly, async (req, res) => {
    try {
        const { email } = req.body;
        const hash = await hashPassword('123456');
        await sql`UPDATE users SET password_hash = ${hash}, first_login = true WHERE email = ${email}`;
        res.json({ message: 'Senha resetada para 123456' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/users-by-leader', auth, async (req, res) => {
    try {
        const { name, email, password, role, department_id } = req.body;

        if (req.user.role !== 'lider' && req.user.role !== 'pastor' && !req.user.is_leader) {
            return res.status(403).json({ error: 'Apenas líderes podem criar usuários' });
        }
        if (!name || !email || !password) {
            return res.status(400).json({ error: 'Nome, e-mail e senha são obrigatórios' });
        }

        const existing = await sql`SELECT * FROM users WHERE email = ${email}`;
        if (existing.length > 0) {
            return res.status(400).json({ error: 'E-mail já cadastrado' });
        }

        const deptId = department_id || req.user.department_id;
        if (!deptId) {
            return res.status(400).json({ error: 'Departamento não informado' });
        }

        const dept = await sql`SELECT * FROM departments WHERE id = ${deptId} AND is_active = true`;
        if (dept.length === 0) {
            return res.status(404).json({ error: 'Departamento não encontrado' });
        }

        const hash = await hashPassword(password);
        const isLeader = (role === 'lider');

        let userRole = 'colaborador';
        if (role === 'lider') userRole = 'lider';
        else if (role === 'ministro') userRole = 'ministro';
        else if (role === 'musico') userRole = 'musico';
        else userRole = 'colaborador';

        const result = await sql`
            INSERT INTO users (name, email, password_hash, role, department_id, department_name, phone, first_login, is_leader)
            VALUES (${name}, ${email}, ${hash}, ${userRole}, ${deptId}, ${dept[0].name}, '', true, ${isLeader})
            RETURNING id, name, email, role, department_id, department_name, is_leader
        `;

        const memberRole = isLeader ? 'lider' : (role || 'membro');
        await sql`
            INSERT INTO department_members (department_id, user_id, role)
            VALUES (${deptId}, ${result[0].id}, ${memberRole})
            ON CONFLICT (department_id, user_id) DO UPDATE SET role = ${memberRole}
        `;

        if (isLeader) {
            await sql`UPDATE departments SET leader_id = ${result[0].id} WHERE id = ${deptId}`;
        }

        res.status(201).json({
            success: true,
            message: 'Usuário criado com sucesso!',
            user: result[0],
            department_name: dept[0].name,
            member_role: memberRole
        });
    } catch (error) {
        console.error('❌ Erro ao criar usuário por líder:', error);
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== DEPARTAMENTOS =====
// ============================================

app.post('/api/departments', auth, pastorOnly, async (req, res) => {
    try {
        const { name, description } = req.body;
        const result = await sql`
            INSERT INTO departments (name, description, created_by)
            VALUES (${name}, ${description || ''}, ${req.user.id})
            RETURNING *
        `;
        res.status(201).json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/departments', auth, async (req, res) => {
    try {
        const depts = await sql`
            SELECT d.*, u.name as leader_name
            FROM departments d
            LEFT JOIN users u ON d.leader_id = u.id
            WHERE d.is_active = true
            ORDER BY d.name
        `;
        res.json(depts);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/departments/active', async (req, res) => {
    try {
        const depts = await sql`
            SELECT id, name, description, leader_id
            FROM departments WHERE is_active = true ORDER BY name
        `;
        res.json(depts);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/departments/:id', auth, pastorOnly, async (req, res) => {
    try {
        await sql`UPDATE departments SET is_active = false WHERE id = ${req.params.id}`;
        res.json({ message: 'Departamento removido' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== MEMBROS DO DEPARTAMENTO =====
// ============================================

app.get('/api/departments/:id/members', auth, async (req, res) => {
    try {
        const members = await sql`
            SELECT u.id, u.name, u.email, u.phone, u.role, u.is_leader, 
                   dm.role as member_role, dm.joined_at
            FROM users u
            JOIN department_members dm ON u.id = dm.user_id
            WHERE dm.department_id = ${req.params.id}
            ORDER BY u.name
        `;
        res.json(members);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/departments/:id/members', auth, async (req, res) => {
    try {
        const deptId = req.params.id;
        const { user_id, role } = req.body;

        if (!user_id) return res.status(400).json({ error: 'user_id é obrigatório' });

        const user = await sql`SELECT * FROM users WHERE id = ${user_id}`;
        if (user.length === 0) return res.status(404).json({ error: 'Usuário não encontrado' });

        const dept = await sql`SELECT * FROM departments WHERE id = ${deptId} AND is_active = true`;
        if (dept.length === 0) return res.status(404).json({ error: 'Departamento não encontrado' });

        await sql`
            INSERT INTO department_members (department_id, user_id, role)
            VALUES (${deptId}, ${user_id}, ${role || 'membro'})
            ON CONFLICT (department_id, user_id) DO UPDATE SET role = ${role || 'membro'}
        `;

        await sql`
            UPDATE users SET department_id = ${deptId}, department_name = ${dept[0].name}
            WHERE id = ${user_id}
        `;

        if (role === 'lider') {
            await sql`UPDATE users SET is_leader = true WHERE id = ${user_id}`;
            await sql`UPDATE departments SET leader_id = ${user_id} WHERE id = ${deptId}`;
        }

        res.status(201).json({ message: 'Membro adicionado com sucesso' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.put('/api/departments/:id/members/:userId', auth, async (req, res) => {
    try {
        const deptId = req.params.id;
        const userId = req.params.userId;
        const { role } = req.body;

        await sql`
            UPDATE department_members SET role = ${role}
            WHERE department_id = ${deptId} AND user_id = ${userId}
        `;

        if (role === 'lider') {
            await sql`UPDATE users SET is_leader = true WHERE id = ${userId}`;
            await sql`UPDATE departments SET leader_id = ${userId} WHERE id = ${deptId}`;
        } else {
            await sql`UPDATE users SET is_leader = false WHERE id = ${userId}`;
        }

        res.json({ message: 'Função atualizada com sucesso' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/departments/:id/members/:userId', auth, async (req, res) => {
    try {
        const deptId = req.params.id;
        const userId = req.params.userId;

        await sql`
            DELETE FROM department_members
            WHERE department_id = ${deptId} AND user_id = ${userId}
        `;

        const otherDepts = await sql`SELECT * FROM department_members WHERE user_id = ${userId}`;
        if (otherDepts.length === 0) {
            await sql`UPDATE users SET department_id = NULL, department_name = NULL, is_leader = false WHERE id = ${userId}`;
        }

        res.json({ message: 'Membro removido com sucesso' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== ESTUDOS =====
// ============================================

app.post('/api/studies', auth, uploadFields, async (req, res) => {
    try {
        const { title, description, file_url } = req.body;
        let image_base64 = null;
        let file_base64 = null;

        if (req.files?.image?.[0]) {
            image_base64 = req.files.image[0].buffer.toString('base64');
        }
        if (req.files?.file?.[0]) {
            file_base64 = req.files.file[0].buffer.toString('base64');
        }

        if (!title || title.trim() === '') {
            return res.status(400).json({ success: false, error: 'Título é obrigatório' });
        }
        if (!image_base64 && !file_base64 && !file_url) {
            return res.status(400).json({ success: false, error: 'Envie pelo menos uma imagem, PDF ou link' });
        }

        const result = await sql`
            INSERT INTO studies (title, description, file_url, image_base64, file_base64)
            VALUES (${title.trim()}, ${description || ''}, ${file_url || ''}, ${image_base64 || ''}, ${file_base64 || ''})
            RETURNING id, title, description, file_url
        `;

        res.status(201).json({ success: true, message: 'Estudo criado!', study: result[0] });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
});

app.get('/api/studies/:id/pdf', async (req, res) => {
    try {
        const study = await sql`SELECT * FROM studies WHERE id = ${req.params.id}`;
        if (study.length === 0) return res.status(404).json({ error: 'Estudo não encontrado' });

        const s = study[0];

        if (s.file_base64) {
            const pdfBuffer = Buffer.from(s.file_base64, 'base64');
            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader('Content-Disposition', `attachment; filename="${s.title || 'estudo'}.pdf"`);
            return res.send(pdfBuffer);
        }

        if (s.file_url) return res.redirect(s.file_url);

        res.status(404).json({ error: 'PDF não disponível' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/studies', async (req, res) => {
    try {
        const studies = await sql`SELECT * FROM studies ORDER BY created_at DESC`;
        res.json(studies);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/studies/:id', auth, pastorOnly, async (req, res) => {
    try {
        await sql`DELETE FROM studies WHERE id = ${req.params.id}`;
        res.json({ message: 'Estudo removido' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== PRODUTOS =====
// ============================================

app.post('/api/products', auth, upload.single('image'), async (req, res) => {
    try {
        const { name, description, price, stock, category } = req.body;
        let image_base64 = null;
        if (req.file) image_base64 = req.file.buffer.toString('base64');

        if (!name || !name.trim()) return res.status(400).json({ error: 'Nome é obrigatório' });

        const result = await sql`
            INSERT INTO products (name, description, price, image_base64, stock, category)
            VALUES (${name.trim()}, ${description || ''}, ${parseFloat(price) || 0}, ${image_base64}, ${parseInt(stock) || 0}, ${category || ''})
            RETURNING *
        `;
        res.status(201).json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/products', async (req, res) => {
    try {
        const { available } = req.query;
        let products;
        if (available === 'true' || available === '1') {
            // Apenas produtos com estoque disponivel (para o Index nao mostrar esgotados)
            products = await sql`SELECT * FROM products WHERE stock > 0 OR stock IS NULL ORDER BY name`;
        } else {
            products = await sql`SELECT * FROM products ORDER BY name`;
        }
        res.json(products);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/products/:id', auth, pastorOnly, async (req, res) => {
    try {
        await sql`DELETE FROM products WHERE id = ${req.params.id}`;
        res.json({ message: 'Produto removido' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== EVENTOS =====
// ============================================

app.post('/api/events', auth, upload.single('image'), async (req, res) => {
    try {
        const { title, description, date, price } = req.body;
        let image_base64 = null;
        if (req.file) image_base64 = req.file.buffer.toString('base64');

        if (!title || !title.trim()) return res.status(400).json({ error: 'Título é obrigatório' });

        const result = await sql`
            INSERT INTO events (title, description, date, image_base64, price)
            VALUES (${title.trim()}, ${description || ''}, ${date || new Date()}, ${image_base64}, ${parseFloat(price) || 0})
            RETURNING *
        `;
        res.status(201).json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/events', async (req, res) => {
    try {
        const events = await sql`SELECT * FROM events ORDER BY date DESC`;
        res.json(events);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/events/active', async (req, res) => {
    try {
        const events = await sql`
            SELECT id, title, description, date, price, image_base64
            FROM events WHERE date >= NOW() ORDER BY date ASC
        `;
        res.json(events);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/events/:id', auth, pastorOnly, async (req, res) => {
    try {
        await sql`DELETE FROM events WHERE id = ${req.params.id}`;
        res.json({ message: 'Evento removido' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== DATAS DE BATISMO =====
// ============================================

app.get('/api/baptism-dates', async (req, res) => {
    try {
        const dates = await sql`
            SELECT id, date, title, description, max_participants, current_participants
            FROM baptism_dates 
            WHERE is_active = true AND date >= NOW()
            ORDER BY date ASC
        `;
        res.json(dates);
    } catch (error) {
        console.error('❌ Erro ao buscar datas de batismo:', error);
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/baptism-dates', auth, pastorOnly, async (req, res) => {
    try {
        const { date, title, description, max_participants } = req.body;
        if (!date) return res.status(400).json({ error: 'Data é obrigatória' });

        const result = await sql`
            INSERT INTO baptism_dates (date, title, description, max_participants, created_by)
            VALUES (${date}, ${title || 'Batismo'}, ${description || ''}, ${parseInt(max_participants) || 20}, ${req.user.id})
            RETURNING *
        `;
        res.status(201).json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/baptism-dates/:id', auth, pastorOnly, async (req, res) => {
    try {
        await sql`UPDATE baptism_dates SET is_active = false WHERE id = ${req.params.id}`;
        res.json({ message: 'Data removida' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== CARROSSEL =====
// ============================================

app.post('/api/carousel', auth, pastorOnly, upload.single('image'), async (req, res) => {
    try {
        const { title, subtitle, description, link } = req.body;
        if (!req.file) return res.status(400).json({ error: 'Imagem é obrigatória' });

        const image_base64 = req.file.buffer.toString('base64');

        const result = await sql`
            INSERT INTO carousel_images (title, subtitle, description, image_base64, link, order_position)
            VALUES (${title || ''}, ${subtitle || ''}, ${description || ''}, ${image_base64}, ${link || ''}, 
                (SELECT COALESCE(MAX(order_position), 0) + 1 FROM carousel_images))
            RETURNING *
        `;
        res.status(201).json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/carousel', async (req, res) => {
    try {
        const images = await sql`
            SELECT * FROM carousel_images WHERE active = true ORDER BY order_position, created_at
        `;
        res.json(images);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/carousel/:id', auth, pastorOnly, async (req, res) => {
    try {
        await sql`DELETE FROM carousel_images WHERE id = ${req.params.id}`;
        res.json({ message: 'Imagem removida' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== ORAÇÕES =====
// ============================================

app.post('/api/prayers', async (req, res) => {
    try {
        const { name, request } = req.body;
        const result = await sql`
            INSERT INTO prayers (name, request)
            VALUES (${name || 'Anônimo'}, ${request})
            RETURNING *
        `;
        // Notifica o pastor sobre novo pedido de oração
        enviarPushParaRole('pastor',
            '🙏 Novo Pedido de Oração',
            `${name || 'Anônimo'}: ${(request || '').substring(0, 60)}${(request || '').length > 60 ? '...' : ''}`,
            { url: '/admin', section: 'oracoes' }
        ).catch(() => {});
        res.status(201).json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/prayers', auth, async (req, res) => {
    try {
        const prayers = await sql`SELECT * FROM prayers ORDER BY created_at DESC`;
        res.json(prayers);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.put('/api/prayers/:id/read', auth, async (req, res) => {
    try {
        await sql`UPDATE prayers SET is_read = TRUE WHERE id = ${req.params.id}`;
        res.json({ message: 'Marcado como lido' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== PEDIDOS =====
// ============================================

app.post('/api/orders', async (req, res) => {
    try {
        const { user_name, user_email, user_phone, items, total, payment_id, payment_method, status } = req.body;

        console.log('📝 Criando pedido para:', user_email);

        const result = await sql`
            INSERT INTO orders (user_name, user_email, user_phone, items, total, payment_id, payment_method, status)
            VALUES (${user_name}, ${user_email}, ${user_phone || ''}, ${JSON.stringify(items)}, ${total}, ${payment_id}, ${payment_method}, ${status || 'pending'})
            RETURNING *
        `;

        // Decrementa o estoque dos produtos quando o pedido eh criado (reserva)
        // Quando o pagamento for aprovado o estoque ja estava reservado.
        // Se o pagamento falhar depois, nao reestocamos automaticamente parasimplicidade.
        try {
            const itemsArr = Array.isArray(items) ? items : JSON.parse(items || '[]');
            for (const it of itemsArr) {
                const qty = parseInt(it.quantity || 1);
                if (it.id && qty > 0) {
                    await sql`
                        UPDATE products SET stock = GREATEST(stock - ${qty}, 0)
                        WHERE id = ${parseInt(it.id)}
                    `;
                }
            }
        } catch (e) { console.error('⚠️ Erro ao decrementar estoque:', e.message); }

        res.status(201).json(result[0]);
    } catch (error) {
        console.error('❌ Erro ao criar pedido:', error);
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/orders', auth, async (req, res) => {
    try {
        const orders = await sql`SELECT * FROM orders ORDER BY created_at DESC`;
        res.json(orders);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/sales-stats', auth, pastorOnly, async (req, res) => {
    try {
        const totalSales = await sql`
            SELECT COUNT(*) as count, COALESCE(SUM(total), 0) as total FROM orders WHERE status = 'approved'
        `;
        const salesByDay = await sql`
            SELECT DATE(created_at) as date, COUNT(*) as count, COALESCE(SUM(total), 0) as total 
            FROM orders 
            WHERE created_at >= NOW() - INTERVAL '7 days' AND status = 'approved'
            GROUP BY DATE(created_at) ORDER BY date DESC
        `;
        res.json({ total: totalSales[0] || { count: 0, total: 0 }, byDay: salesByDay || [] });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== INSCRIÇÕES =====
// ============================================

app.post('/api/registrations', async (req, res) => {
    try {
        const { type, name, email, phone, department_name, event_name, details, amount, is_paid, birth_date, baptism_date, baptism_date_id } = req.body;

        let finalDetails = details || '';
        if (type === 'baptism' && birth_date) {
            finalDetails = `Data de Nascimento: ${new Date(birth_date).toLocaleDateString('pt-BR')}\n`;
            if (baptism_date) {
                finalDetails += `Data do Batismo: ${new Date(baptism_date).toLocaleDateString('pt-BR')}\n`;
            }
            finalDetails += details || '';

            if (baptism_date_id) {
                await sql`
                    UPDATE baptism_dates 
                    SET current_participants = current_participants + 1 
                    WHERE id = ${baptism_date_id}
                `;
            }
        }

        const result = await sql`
            INSERT INTO registrations (type, name, email, phone, department_name, event_name, details, amount, is_paid)
            VALUES (${type}, ${name}, ${email || ''}, ${phone || ''}, ${department_name || ''}, ${event_name || ''}, ${finalDetails || ''}, ${parseFloat(amount) || 0}, ${is_paid || false})
            RETURNING *
        `;

        res.status(201).json(result[0]);
    } catch (error) {
        console.error('❌ Erro inscrição:', error);
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/registrations', auth, async (req, res) => {
    try {
        const registrations = await sql`SELECT * FROM registrations ORDER BY created_at DESC`;
        res.json(registrations);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.put('/api/registrations/:id/approve', auth, async (req, res) => {
    try {
        await sql`UPDATE registrations SET status = 'approved' WHERE id = ${req.params.id}`;
        res.json({ message: 'Inscrição aprovada' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/registrations/:id', auth, async (req, res) => {
    try {
        await sql`DELETE FROM registrations WHERE id = ${req.params.id}`;
        res.json({ message: 'Inscrição removida' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== DOAÇÕES =====
// ============================================

app.post('/api/donations', async (req, res) => {
    try {
        const { user_name, user_email, user_phone, type, amount, payment_id, payment_method, status } = req.body;

        console.log('📝 Registrando doação de:', user_email);

        const result = await sql`
            INSERT INTO donations (user_name, user_email, user_phone, type, amount, payment_id, payment_method, status)
            VALUES (${user_name}, ${user_email}, ${user_phone || ''}, ${type}, ${amount}, ${payment_id}, ${payment_method}, ${status || 'pending'})
            RETURNING *
        `;

        res.status(201).json(result[0]);
    } catch (error) {
        console.error('❌ Erro ao criar doação:', error);
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/donations', auth, async (req, res) => {
    try {
        const donations = await sql`SELECT * FROM donations ORDER BY created_at DESC`;
        res.json(donations);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== ENVIAR EMAIL DE CONFIRMAÇÃO =====
// ============================================
app.post('/api/send-confirmation-email', async (req, res) => {
    try {
        const { payment_id } = req.body;

        if (!payment_id) {
            return res.status(400).json({ error: 'payment_id é obrigatório' });
        }

        console.log('📧 Solicitação de email para:', payment_id);

        const orders = await sql`SELECT * FROM orders WHERE payment_id = ${payment_id}`;
        const donations = await sql`SELECT * FROM donations WHERE payment_id = ${payment_id}`;

        const item = orders[0] || donations[0];
        const isOrder = orders.length > 0;

        if (!item) {
            console.log('⚠️ Pagamento não encontrado:', payment_id);
            return res.status(404).json({ error: 'Pagamento não encontrado' });
        }
        if (item.email_sent) {
            console.log('⚠️ Email já foi enviado');
            return res.json({ success: true, message: 'Email já enviado anteriormente', already_sent: true });
        }
        if (item.status !== 'approved') {
            console.log('⚠️ Pagamento não aprovado ainda:', item.status);
            return res.status(400).json({ error: 'Pagamento não foi aprovado', status: item.status });
        }

        let emailEnviado = false;

        if (isOrder) {
            let items = [];
            try { items = JSON.parse(item.items || '[]'); } catch {}
            emailEnviado = await enviarEmailCompra({
                email: item.user_email,
                nome: item.user_name,
                items: items,
                total: item.total,
                data: new Date(),
                paymentId: payment_id
            });
        } else {
            emailEnviado = await enviarEmailDizimoOferta({
                email: item.user_email,
                nome: item.user_name,
                tipo: item.type,
                valor: item.amount,
                data: new Date(),
                paymentId: payment_id
            });
        }

        if (emailEnviado) {
            if (isOrder) {
                await sql`UPDATE orders SET email_sent = true WHERE id = ${item.id}`;
            } else {
                await sql`UPDATE donations SET email_sent = true WHERE id = ${item.id}`;
            }
            console.log('✅ Email enviado e marcado!');
            return res.json({ success: true, message: 'Email enviado!' });
        } else {
            return res.status(500).json({ error: 'Falha ao enviar email' });
        }
    } catch (error) {
        console.error('❌ Erro ao enviar email:', error);
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== ANIVERSARIANTES =====
// ============================================

app.get('/api/birthdays', async (req, res) => {
    try {
        const currentMonth = new Date().getMonth() + 1;
        const birthdayMembers = await sql`
            SELECT id, name, birth_date, phone, department_name
            FROM members 
            WHERE is_active = true 
            AND EXTRACT(MONTH FROM birth_date) = ${currentMonth}
            ORDER BY EXTRACT(DAY FROM birth_date)
        `;
        res.json(birthdayMembers);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== MEMBROS =====
// ============================================

app.post('/api/members', auth, async (req, res) => {
    try {
        const { name, email, phone, birth_date, marital_status, spouse_name, children, baptism_date, baptism_place, address, department_id, department_name, notes } = req.body;

        if (!name) return res.status(400).json({ error: 'Nome é obrigatório' });

        const result = await sql`
            INSERT INTO members (name, email, phone, birth_date, marital_status, spouse_name, children, baptism_date, baptism_place, address, department_id, department_name, notes, created_by)
            VALUES (${name}, ${email}, ${phone}, ${birth_date}, ${marital_status}, ${spouse_name}, ${children}, ${baptism_date}, ${baptism_place}, ${address}, ${department_id}, ${department_name}, ${notes}, ${req.user.id})
            RETURNING *
        `;
        res.status(201).json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/members', auth, async (req, res) => {
    try {
        const members = await sql`
            SELECT * FROM members WHERE is_active = true ORDER BY name
        `;
        res.json(members);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/members/:id', auth, async (req, res) => {
    try {
        await sql`UPDATE members SET is_active = false WHERE id = ${req.params.id}`;
        res.json({ message: 'Membro removido' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== FREQUÊNCIA =====
// ============================================

app.post('/api/attendance', auth, async (req, res) => {
    try {
        const { member_id, event_date, service_type, present } = req.body;
        if (!member_id || !event_date) return res.status(400).json({ error: 'Membro e data são obrigatórios' });

        const result = await sql`
            INSERT INTO attendance (member_id, event_date, service_type, present, check_in_time)
            VALUES (${member_id}, ${event_date}, ${service_type || 'domingo'}, ${present || false}, ${present ? new Date() : null})
            ON CONFLICT (member_id, event_date, service_type) 
            DO UPDATE SET present = ${present || false}, check_in_time = ${present ? new Date() : null}
            RETURNING *
        `;
        res.status(201).json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/attendance/date/:date', auth, async (req, res) => {
    try {
        const records = await sql`
            SELECT a.*, m.name as member_name
            FROM attendance a
            LEFT JOIN members m ON a.member_id = m.id
            WHERE a.event_date = ${req.params.date}
            ORDER BY a.created_at DESC
        `;
        res.json(records);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== DÍZIMOS (CORRIGIDO - MEMBRO OU VISITANTE) =====
// ============================================

app.post('/api/tithes', auth, async (req, res) => {
    try {
        const {
            member_id,
            member_name,
            visitor_email,
            visitor_phone,
            type,
            amount,
            payment_method,
            payment_date,
            description
        } = req.body;

        if (!type || !amount) {
            return res.status(400).json({ error: 'Tipo e valor são obrigatórios' });
        }

        let finalName = (member_name || '').trim();
        let finalEmail = null;
        let finalPhone = visitor_phone || '';
        let finalMemberId = member_id || null;

        // Se for membro cadastrado
        if (finalMemberId) {
            const member = await sql`SELECT name, email, phone FROM members WHERE id = ${finalMemberId}`;
            if (member.length > 0) {
                finalName = member[0].name;
                finalEmail = member[0].email;
                finalPhone = member[0].phone || finalPhone;
            } else {
                // ID inválido → trata como visitante
                finalMemberId = null;
            }
        } else {
            // Visitante: usa email fornecido (opcional)
            finalEmail = visitor_email || null;
        }

        if (!finalName) finalName = 'Visitante';

        const result = await sql`
            INSERT INTO tithes (
                member_id, member_name, visitor_email, visitor_phone,
                type, amount, payment_method, payment_date, description, received_by
            )
            VALUES (
                ${finalMemberId}, ${finalName}, ${finalEmail || ''}, ${finalPhone || ''},
                ${type}, ${amount}, ${payment_method || 'dinheiro'},
                ${payment_date || new Date()}, ${description || ''}, ${req.user.id}
            )
            RETURNING *
        `;

        // Envia email de confirmação (só se tiver email válido)
        if (finalEmail && finalEmail.includes('@') && transporter) {
            enviarEmailDizimoOferta({
                email: finalEmail,
                nome: finalName,
                tipo: type,
                valor: amount,
                data: payment_date || new Date(),
                paymentId: `TITHE-${result[0].id}`
            }).catch(err => console.error('❌ Erro email dízimo:', err.message));
        }

        res.status(201).json(result[0]);
    } catch (error) {
        console.error('❌ Erro ao registrar dízimo:', error);
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/tithes', auth, async (req, res) => {
    try {
        // Busca dízimos manuais + doações via PIX confirmadas (status='approved')
        // Doações PIX pendentes NÃO aparecem no histórico (só na aba Doações/Pendentes)
        const tithes = await sql`
            SELECT id, member_id, member_name, visitor_email, visitor_phone,
                   type, amount, payment_method, payment_date, description,
                   received_by, created_at, 'manual' as source
            FROM tithes
            UNION ALL
            SELECT id, NULL as member_id, user_name as member_name,
                   user_email as visitor_email, user_phone as visitor_phone,
                   type, amount, COALESCE(payment_method, 'pix') as payment_method,
                   created_at as payment_date, NULL as description,
                   NULL as received_by, created_at, 'pix' as source
            FROM donations
            WHERE status = 'approved'
            ORDER BY payment_date DESC
        `;
        res.json(tithes);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/tithes/summary', auth, async (req, res) => {
    try {
        // Soma dízimos manuais + doações PIX confirmadas
        const result = await sql`
            SELECT type, COUNT(*) as count, SUM(amount) as total FROM (
                SELECT type, amount FROM tithes
                UNION ALL
                SELECT type, amount FROM donations WHERE status = 'approved'
            ) combined
            GROUP BY type
        `;
        const total = result.reduce((sum, r) => sum + parseFloat(r.total || 0), 0);
        res.json({ by_type: result, total });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== CONTAS =====
// ============================================

app.post('/api/bills', auth, async (req, res) => {
    try {
        const { description, category, amount, due_date, notes } = req.body;
        if (!description || !category || !amount || !due_date) {
            return res.status(400).json({ error: 'Preencha todos os campos' });
        }

        const result = await sql`
            INSERT INTO bills (description, category, amount, due_date, notes, created_by)
            VALUES (${description}, ${category}, ${amount}, ${due_date}, ${notes || ''}, ${req.user.id})
            RETURNING *
        `;
        res.status(201).json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/bills', auth, async (req, res) => {
    try {
        const bills = await sql`SELECT * FROM bills ORDER BY due_date ASC, paid ASC`;
        res.json(bills);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.put('/api/bills/:id/pay', auth, async (req, res) => {
    try {
        const { payment_date, payment_method } = req.body;
        const result = await sql`
            UPDATE bills SET paid = true, payment_date = ${payment_date || new Date()}, payment_method = ${payment_method || 'dinheiro'}
            WHERE id = ${req.params.id}
            RETURNING *
        `;
        if (result.length === 0) return res.status(404).json({ error: 'Conta não encontrada' });
        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/bills/:id', auth, async (req, res) => {
    try {
        await sql`DELETE FROM bills WHERE id = ${req.params.id}`;
        res.json({ message: 'Conta removida' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/bills/summary', auth, async (req, res) => {
    try {
        const summary = await sql`
            SELECT 
                COUNT(*) as total,
                SUM(CASE WHEN paid = false THEN amount ELSE 0 END) as pending,
                SUM(CASE WHEN paid = true THEN amount ELSE 0 END) as paid_total,
                COUNT(CASE WHEN paid = false THEN 1 ELSE 0 END) as pending_count,
                COUNT(CASE WHEN paid = true THEN 1 ELSE 0 END) as paid_count
            FROM bills
        `;
        res.json({ summary: summary[0] });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== CÉLULAS =====
// ============================================

app.post('/api/celulas', auth, pastorOnly, async (req, res) => {
    try {
        const { nome, lider_id, endereco, dias_reuniao, horario, descricao } = req.body;
        if (!nome) return res.status(400).json({ error: 'Nome é obrigatório' });

        const result = await sql`
            INSERT INTO celulas (nome, lider_id, endereco, dias_reuniao, horario, descricao, created_by)
            VALUES (${nome}, ${lider_id || null}, ${endereco || ''}, ${dias_reuniao || ''}, ${horario || ''}, ${descricao || ''}, ${req.user.id})
            RETURNING *
        `;
        res.status(201).json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/celulas', async (req, res) => {
    try {
        const celulas = await sql`
            SELECT c.*, u.name as lider_nome,
                (SELECT COUNT(*) FROM celula_membros cm2 WHERE cm2.celula_id = c.id AND cm2.is_active = true) as membros_ativos,
                (SELECT COUNT(*) FROM celula_decisoes cd WHERE cd.celula_id = c.id AND cd.tipo = 'batismo') as batizados,
                (SELECT COUNT(*) FROM celula_decisoes cd WHERE cd.celula_id = c.id AND cd.tipo = 'decisao') as decisoes
            FROM celulas c
            LEFT JOIN users u ON c.lider_id = u.id
            WHERE c.is_active = true
            ORDER BY c.nome
        `;
        res.json(celulas);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/celulas/:id', auth, pastorOnly, async (req, res) => {
    try {
        await sql`UPDATE celulas SET is_active = false WHERE id = ${req.params.id}`;
        res.json({ message: 'Célula removida' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/celulas/:id/membros', auth, async (req, res) => {
    try {
        const { membro_id } = req.body;
        if (!membro_id) return res.status(400).json({ error: 'Membro é obrigatório' });

        await sql`
            INSERT INTO celula_membros (celula_id, membro_id)
            VALUES (${req.params.id}, ${membro_id})
            ON CONFLICT (celula_id, membro_id) DO UPDATE SET is_active = true
        `;
        res.json({ message: 'Membro adicionado' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== LIVES =====
// ============================================

app.post('/api/lives/start', auth, async (req, res) => {
    try {
        const { titulo, descricao } = req.body;

        if (req.user.role !== 'pastor') {
            return res.status(403).json({ error: 'Apenas o pastor pode iniciar uma live' });
        }

        const activeLive = await sql`SELECT * FROM lives WHERE status = 'live'`;
        if (activeLive.length > 0) {
            return res.status(400).json({ error: 'Já existe uma live ativa' });
        }

        const streamKey = 'live_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8);

        const result = await sql`
            INSERT INTO lives (titulo, descricao, status, stream_key, iniciada_por, started_at)
            VALUES (${titulo || 'Live NJ Cabuçu'}, ${descricao || ''}, 'live', ${streamKey}, ${req.user.id}, NOW())
            RETURNING *
        `;
        res.status(201).json(result[0]);
    } catch (error) {
        console.error('❌ Erro ao iniciar live:', error);
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/lives/end/:id', auth, async (req, res) => {
    try {
        const { id } = req.params;

        const live = await sql`SELECT * FROM lives WHERE id = ${id}`;
        if (live.length === 0) return res.status(404).json({ error: 'Live não encontrada' });
        if (live[0].status === 'ended') return res.status(400).json({ error: 'Live já encerrada' });

        const result = await sql`
            UPDATE lives SET status = 'ended', ended_at = NOW() WHERE id = ${id} RETURNING *
        `;

        await sql`UPDATE live_viewers SET left_at = NOW() WHERE live_id = ${id} AND left_at IS NULL`;

        res.json({ message: 'Live encerrada!', live: result[0] });
    } catch (error) {
        console.error('❌ Erro ao encerrar live:', error);
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/lives/active', async (req, res) => {
    try {
        const lives = await sql`
            SELECT l.*, u.name as iniciada_por_nome
            FROM lives l
            LEFT JOIN users u ON l.iniciada_por = u.id
            WHERE l.status = 'live'
            ORDER BY l.started_at DESC
        `;

        if (lives.length === 0) {
            return res.json({ status: 'offline', message: 'Nenhuma live ativa' });
        }

        const live = lives[0];
        const viewers = await sql`
            SELECT COUNT(*) as total FROM live_viewers WHERE live_id = ${live.id} AND left_at IS NULL
        `;
        live.viewers = viewers[0]?.total || 0;

        res.json(live);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/lives/history', auth, async (req, res) => {
    try {
        const lives = await sql`
            SELECT l.*, u.name as iniciada_por_nome
            FROM lives l
            LEFT JOIN users u ON l.iniciada_por = u.id
            WHERE l.status != 'offline'
            ORDER BY l.created_at DESC LIMIT 50
        `;
        res.json(lives);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/lives/:id/viewer', async (req, res) => {
    try {
        const { viewer_id } = req.body;
        await sql`
            INSERT INTO live_viewers (live_id, viewer_id)
            VALUES (${req.params.id}, ${viewer_id || 'anonymous_' + Date.now()})
            ON CONFLICT DO NOTHING
        `;
        const count = await sql`
            SELECT COUNT(*) as total FROM live_viewers WHERE live_id = ${req.params.id} AND left_at IS NULL
        `;
        await sql`UPDATE lives SET viewers = ${count[0].total} WHERE id = ${req.params.id}`;
        res.json({ viewers: count[0].total });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== REFLEXÕES =====
// ============================================

app.get('/api/pastor-reflections', async (req, res) => {
    try {
        const reflections = await sql`
            SELECT r.*, u.name as created_by_name
            FROM pastor_reflections r
            LEFT JOIN users u ON r.created_by = u.id
            ORDER BY r.created_at DESC
        `;
        res.json(reflections);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/pastor-reflections', auth, pastorOnly, async (req, res) => {
    try {
        const { title, description, link } = req.body;
        if (!title || !link) return res.status(400).json({ error: 'Título e link obrigatórios' });

        const youtubeRegex = /(?:youtube\.com\/watch\?v=|youtu\.be\/)([^&\?]+)/;
        if (!youtubeRegex.test(link)) return res.status(400).json({ error: 'Link inválido do YouTube' });

        const result = await sql`
            INSERT INTO pastor_reflections (title, description, link, created_by)
            VALUES (${title}, ${description || ''}, ${link}, ${req.user.id})
            RETURNING *
        `;
        res.status(201).json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/pastor-reflections/:id', auth, pastorOnly, async (req, res) => {
    try {
        await sql`DELETE FROM pastor_reflections WHERE id = ${req.params.id}`;
        res.json({ message: 'Reflexão removida' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== CONFIGURAÇÕES =====
// ============================================

// ===== PUSH NOTIFICATIONS =====
// Retorna a VAPID public key (público, qualquer um pode ver)
app.get('/api/push/vapid-public-key', (req, res) => {
    const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || 'BP19kizwimK4dA4cqkh4tEjLBqiL9KkEp-PmpeEJ41vlRqlqOt3ZTnJ_Hb22LmtBlrrhMZGGcnBnvDa-tGiZQSA';
    res.json({ publicKey: VAPID_PUBLIC_KEY });
});

// Recebe subscription do navegador e salva no banco
// Se tiver token (logado), associa com user_id
// Se não tiver token (visitante), salva como anônimo (user_id NULL) - recebe broadcasts
app.post('/api/push/subscribe', async (req, res) => {
    try {
        const { endpoint, keys } = req.body;
        if (!endpoint || !keys || !keys.p256dh || !keys.auth) {
            return res.status(400).json({ error: 'Subscription inválida' });
        }

        // Tenta identificar o usuário pelo token (opcional)
        let userId = null;
        const authHeader = req.headers.authorization;
        if (authHeader && authHeader.startsWith('Bearer ')) {
            const token = authHeader.split(' ')[1];
            try {
                const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret');
                userId = decoded.id;
            } catch (e) {
                // Token inválido = visitante anônimo
            }
        }

        // Upsert: se já existe pra este endpoint, atualiza; senão insere
        await sql`
            INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
            VALUES (${userId}, ${endpoint}, ${keys.p256dh}, ${keys.auth})
            ON CONFLICT (endpoint) DO UPDATE SET p256dh = ${keys.p256dh}, auth = ${keys.auth}, user_id = ${userId}
        `;
        res.json({ success: true, userId: userId ? 'associado' : 'anonimo' });
    } catch (error) {
        console.error('❌ Erro ao salvar subscription:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// Remove subscription
app.post('/api/push/unsubscribe', async (req, res) => {
    try {
        const { endpoint } = req.body;
        if (!endpoint) return res.status(400).json({ error: 'Endpoint obrigatório' });
        await sql`DELETE FROM push_subscriptions WHERE endpoint = ${endpoint}`;
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Broadcast: envia notificação para TODOS os inscritos (visitantes + equipe)
// Só pastor pode disparar broadcast
app.post('/api/push/broadcast', auth, async (req, res) => {
    try {
        if (req.user.role !== 'pastor') {
            return res.status(403).json({ error: 'Apenas o pastor pode enviar broadcasts' });
        }
        const { titulo, corpo, url } = req.body;
        if (!titulo || !corpo) {
            return res.status(400).json({ error: 'Título e corpo são obrigatórios' });
        }

        if (!webpush) return res.status(500).json({ error: 'Push não configurado' });

        const allSubs = await sql`SELECT * FROM push_subscriptions`;
        if (!allSubs.length) return res.json({ enviados: 0, motivo: 'sem_inscritos' });

        const payload = JSON.stringify({
            title: titulo,
            body: corpo,
            icon: '/icons/icon-192x192.png',
            badge: '/icons/icon-72x72.png',
            data: { url: url || '/' }
        });

        let enviados = 0, falhas = 0;
        for (const sub of allSubs) {
            try {
                await webpush.sendNotification(
                    { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
                    payload
                );
                enviados++;
            } catch (err) {
                if (err.statusCode === 404 || err.statusCode === 410) {
                    await sql`DELETE FROM push_subscriptions WHERE id = ${sub.id}`;
                }
                falhas++;
            }
        }
        res.json({ enviados, falhas, total: allSubs.length });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Testa envio de notificação pra si mesmo
app.post('/api/push/test', auth, async (req, res) => {
    try {
        const r = await enviarPushParaUsuario(req.user.id, '🔔 Teste de Notificação', 'Se você recebeu isso, as notificações push estão funcionando!');
        res.json({ success: true, enviados: r.enviados });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/settings', async (req, res) => {
    try {
        const settings = await sql`SELECT * FROM site_settings`;
        const obj = {};
        settings.forEach(s => obj[s.key] = s.value);

        if (!obj.cultos) {
            obj.cultos = JSON.stringify([
                { dia: 0, hora: 18, minuto: 0, label: 'Domingo 18:00' },
                { dia: 3, hora: 20, minuto: 0, label: 'Quarta 20:00' },
                { dia: 2, hora: 9, minuto: 0, label: 'Terça 09:00' }
            ]);
        }
        if (!obj.primary_color) obj.primary_color = '#0D47A1';
        if (!obj.site_title) obj.site_title = 'NJ Cabuçu';
        if (!obj.whatsapp) obj.whatsapp = '5521985345627';
        if (!obj.about_mission) obj.about_mission = 'Levar o amor de Deus a todas as pessoas, através da palavra, do louvor e da comunhão.';
        if (!obj.about_vision) obj.about_vision = 'Ser uma igreja relevante, que transforma vidas e impacta a comunidade com o evangelho.';
        if (!obj.about_values) obj.about_values = 'Amor, fé, esperança, serviço e comunhão.';
        if (!obj.youtube_channel) obj.youtube_channel = 'https://www.youtube.com/@novajerusalemcabucu';

        res.json(obj);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/settings', auth, pastorOnly, async (req, res) => {
    try {
        const { key, value } = req.body;
        await sql`
            INSERT INTO site_settings (key, value) VALUES (${key}, ${value})
            ON CONFLICT (key) DO UPDATE SET value = ${value}
        `;
        res.json({ message: 'Configuração atualizada' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== LOGO PERSONALIZADA =====
// ============================================
app.post('/api/settings/logo', auth, pastorOnly, upload.single('logo'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'Nenhuma imagem enviada' });
        if (req.file.size > 2 * 1024 * 1024) return res.status(400).json({ error: 'Imagem muito grande (máx 2MB)' });

        const image_base64 = req.file.buffer.toString('base64');
        const dataUrl = `data:${req.file.mimetype};base64,${image_base64}`;

        await sql`
            INSERT INTO site_settings (key, value) VALUES ('site_logo', ${dataUrl})
            ON CONFLICT (key) DO UPDATE SET value = ${dataUrl}, updated_at = NOW()
        `;
        res.json({ success: true, message: 'Logo atualizada com sucesso!', logo: dataUrl });
    } catch (error) {
        console.error('❌ Erro ao salvar logo:', error);
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/settings/logo', auth, pastorOnly, async (req, res) => {
    try {
        await sql`DELETE FROM site_settings WHERE key = 'site_logo'`;
        res.json({ success: true, message: 'Logo removida. Voltando ao padrão.' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ===== PLANO DE LEITURA BÍBLICA =====

// Cadastra leitor (nome + CPF)
app.post('/api/bible-reading/register', async (req, res) => {
    try {
        const { name, cpf, plan_type } = req.body;
        if (!name || !cpf) return res.status(400).json({ error: 'Nome e CPF obrigatórios' });
        const cleanCpf = cpf.replace(/\D/g, '');
        if (cleanCpf.length !== 11) return res.status(400).json({ error: 'CPF inválido' });

        // Upsert: se já existe o CPF, atualiza; senão cria
        const existing = await sql`SELECT * FROM bible_readers WHERE cpf = ${cleanCpf}`;
        if (existing.length > 0) {
            await sql`UPDATE bible_readers SET name = ${name}, plan_type = ${plan_type || 'one_year'} WHERE cpf = ${cleanCpf}`;
            res.json({ ...existing[0], name, plan_type: plan_type || 'one_year' });
        } else {
            const result = await sql`
                INSERT INTO bible_readers (name, cpf, plan_type)
                VALUES (${name}, ${cleanCpf}, ${plan_type || 'one_year'})
                RETURNING *
            `;
            res.status(201).json(result[0]);
        }
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Busca leitor por CPF
app.get('/api/bible-reading/reader/:cpf', async (req, res) => {
    try {
        const cleanCpf = req.params.cpf.replace(/\D/g, '');
        const readers = await sql`SELECT * FROM bible_readers WHERE cpf = ${cleanCpf}`;
        if (readers.length === 0) return res.status(404).json({ error: 'Leitor não encontrado' });
        res.json(readers[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Marca dia como lido/não lido
app.post('/api/bible-reading/mark', async (req, res) => {
    try {
        const { reader_id, day_number, completed } = req.body;
        if (!reader_id || !day_number) return res.status(400).json({ error: 'reader_id e day_number obrigatórios' });

        await sql`
            INSERT INTO bible_reading_progress (reader_id, day_number, completed, completed_at)
            VALUES (${reader_id}, ${day_number}, ${completed}, ${completed ? new Date() : null})
            ON CONFLICT (reader_id, day_number) DO UPDATE SET completed = ${completed}, completed_at = ${completed ? new Date() : null}
        `;
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Busca progresso do leitor
app.get('/api/bible-reading/progress/:readerId', async (req, res) => {
    try {
        const progress = await sql`SELECT * FROM bible_reading_progress WHERE reader_id = ${req.params.readerId} ORDER BY day_number`;
        res.json(progress);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Gera o plano de leitura (dados dos dias)
app.get('/api/bible-reading/plan/:planType', (req, res) => {
    const planType = req.params.planType;
    const plan = generateBibleReadingPlan(planType);
    res.json(plan);
});

// Função que gera o plano de leitura
function generateBibleReadingPlan(type) {
    // Lista de livros com número de capítulos
    const books = [
        { name: 'Gênesis', abbrev: 'gn', chapters: 50 },
        { name: 'Êxodo', abbrev: 'ex', chapters: 40 },
        { name: 'Levítico', abbrev: 'lv', chapters: 27 },
        { name: 'Números', abbrev: 'nm', chapters: 36 },
        { name: 'Deuteronômio', abbrev: 'dt', chapters: 34 },
        { name: 'Josué', abbrev: 'js', chapters: 24 },
        { name: 'Juízes', abbrev: 'jz', chapters: 21 },
        { name: 'Rute', abbrev: 'rt', chapters: 4 },
        { name: '1 Samuel', abbrev: '1sm', chapters: 31 },
        { name: '2 Samuel', abbrev: '2sm', chapters: 24 },
        { name: '1 Reis', abbrev: '1rs', chapters: 22 },
        { name: '2 Reis', abbrev: '2rs', chapters: 25 },
        { name: '1 Crônicas', abbrev: '1cr', chapters: 29 },
        { name: '2 Crônicas', abbrev: '2cr', chapters: 36 },
        { name: 'Esdras', abbrev: 'ed', chapters: 10 },
        { name: 'Neemias', abbrev: 'ne', chapters: 13 },
        { name: 'Ester', abbrev: 'et', chapters: 10 },
        { name: 'Jó', abbrev: 'jo', chapters: 42 },
        { name: 'Salmos', abbrev: 'sl', chapters: 150 },
        { name: 'Provérbios', abbrev: 'pv', chapters: 31 },
        { name: 'Eclesiastes', abbrev: 'ec', chapters: 12 },
        { name: 'Cânticos', abbrev: 'ct', chapters: 8 },
        { name: 'Isaías', abbrev: 'is', chapters: 66 },
        { name: 'Jeremias', abbrev: 'jr', chapters: 52 },
        { name: 'Lamentações', abbrev: 'lm', chapters: 5 },
        { name: 'Ezequiel', abbrev: 'ez', chapters: 48 },
        { name: 'Daniel', abbrev: 'dn', chapters: 12 },
        { name: 'Oseias', abbrev: 'os', chapters: 14 },
        { name: 'Joel', abbrev: 'jl', chapters: 3 },
        { name: 'Amós', abbrev: 'am', chapters: 9 },
        { name: 'Obadias', abbrev: 'ob', chapters: 1 },
        { name: 'Jonas', abbrev: 'jn', chapters: 4 },
        { name: 'Miqueias', abbrev: 'mq', chapters: 7 },
        { name: 'Naum', abbrev: 'na', chapters: 3 },
        { name: 'Habacuque', abbrev: 'hc', chapters: 3 },
        { name: 'Sofonias', abbrev: 'sf', chapters: 3 },
        { name: 'Ageu', abbrev: 'ag', chapters: 2 },
        { name: 'Zacarias', abbrev: 'zc', chapters: 14 },
        { name: 'Malaquias', abbrev: 'ml', chapters: 4 },
        { name: 'Mateus', abbrev: 'mt', chapters: 28 },
        { name: 'Marcos', abbrev: 'mc', chapters: 16 },
        { name: 'Lucas', abbrev: 'lc', chapters: 24 },
        { name: 'João', abbrev: 'joao', chapters: 21 },
        { name: 'Atos', abbrev: 'at', chapters: 28 },
        { name: 'Romanos', abbrev: 'rm', chapters: 16 },
        { name: '1 Coríntios', abbrev: '1co', chapters: 16 },
        { name: '2 Coríntios', abbrev: '2co', chapters: 13 },
        { name: 'Gálatas', abbrev: 'gl', chapters: 6 },
        { name: 'Efésios', abbrev: 'ef', chapters: 6 },
        { name: 'Filipenses', abbrev: 'fp', chapters: 4 },
        { name: 'Colossenses', abbrev: 'cl', chapters: 4 },
        { name: '1 Tessalonicenses', abbrev: '1ts', chapters: 5 },
        { name: '2 Tessalonicenses', abbrev: '2ts', chapters: 3 },
        { name: '1 Timóteo', abbrev: '1tm', chapters: 6 },
        { name: '2 Timóteo', abbrev: '2tm', chapters: 4 },
        { name: 'Tito', abbrev: 'tt', chapters: 3 },
        { name: 'Filemom', abbrev: 'fm', chapters: 1 },
        { name: 'Hebreus', abbrev: 'hb', chapters: 13 },
        { name: 'Tiago', abbrev: 'tg', chapters: 5 },
        { name: '1 Pedro', abbrev: '1pe', chapters: 5 },
        { name: '2 Pedro', abbrev: '2pe', chapters: 3 },
        { name: '1 João', abbrev: '1jo', chapters: 5 },
        { name: '2 João', abbrev: '2jo', chapters: 1 },
        { name: '3 João', abbrev: '3jo', chapters: 1 },
        { name: 'Judas', abbrev: 'jd', chapters: 1 },
        { name: 'Apocalipse', abbrev: 'ap', chapters: 22 }
    ];

    // Gera lista de todos os capítulos (livro + capítulo)
    const allChapters = [];
    books.forEach(book => {
        for (let c = 1; c <= book.chapters; c++) {
            allChapters.push({ book: book.name, abbrev: book.abbrev, chapter: c });
        }
    });
    const totalChapters = allChapters.length; // 1189

    const plan = [];

    if (type === '4x4') {
        // Desafio 4x4: 4 capítulos por dia, 6 dias por semana, 7º dia descanso
        let day = 1;
        let idx = 0;
        while (idx < totalChapters) {
            const dayChapters = [];
            for (let i = 0; i < 4 && idx < totalChapters; i++) {
                dayChapters.push(allChapters[idx]);
                idx++;
            }
            plan.push({ day, chapters: dayChapters, isRest: false });
            day++;

            // A cada 6 dias, 1 dia de descanso
            if ((day - 1) % 6 === 0) {
                plan.push({ day, chapters: [], isRest: true });
                day++;
            }
        }
    } else {
        // Plano 1 ano: distribui 1189 capítulos em 365 dias (~3.26 por dia)
        const chaptersPerDay = Math.ceil(totalChapters / 365);
        let day = 1;
        let idx = 0;
        while (idx < totalChapters && day <= 365) {
            const dayChapters = [];
            for (let i = 0; i < chaptersPerDay && idx < totalChapters; i++) {
                dayChapters.push(allChapters[idx]);
                idx++;
            }
            plan.push({ day, chapters: dayChapters, isRest: false });
            day++;
        }
    }

    return { type, totalDays: plan.length, totalChapters, plan };
}

// ============================================
// ===== BÍBLIA (PROXY - Free Use Bible API / AO Lab) =====
// ============================================
// Usa a tradução "por_bsl" (Bíblia Portuguesa Mundial) - domínio público, 66 livros.
// API: https://bible.helloao.org/api/por_bsl/<BOOK>/<CHAPTER>.json
// Resposta mantém o formato esperado pelo frontend (verses[] com {verse, text}, e reference).
// ============================================
// ===== BÍBLIA - Múltiplas versões com cache em memória =====
// ============================================
// Fontes:
// - por_bsl  → bible.helloao.org (API online, Bíblia Portuguesa Mundial)
// - acf      → GitHub thiagobodruk/biblia (Almeida Corrigida Fiel - JSON estático, 4MB)
// - nvi      → GitHub thiagobodruk/biblia (Nova Versão Internacional - JSON estático, 4MB)
// - aa       → GitHub thiagobodruk/biblia (Almeida Antiga - JSON estático, 4MB)
//
// Cache: a primeira requisição a cada versão do GitHub baixa o JSON completo
// e guarda em memória. Próximas requisições são instantâneas (a Bíblia inteira fica em RAM).
// Cada versão ocupa ~4MB de memória.

const bibleCache = {}; // { acf: [...], nvi: [...], aa: [...] }
const bibleLoading = {}; // controla carregamento concorrente

// Versões suportadas e suas fontes
const BIBLE_VERSIONS = {
    'por_bsl': { name: 'Bíblia Portuguesa Mundial', source: 'helloao' },
    'acf':     { name: 'ACF - Almeida Corrigida Fiel', source: 'github' },
    'nvi':     { name: 'NVI - Nova Versão Internacional', source: 'github' },
    'aa':      { name: 'AA - Almeida Antiga (1910)', source: 'github' }
};

// Mapeia códigos curtos do frontend → IDs da AO Lab API (apenas para por_bsl)
const bookMapHelloao = {
    'gn':'GEN','ex':'EXO','lv':'LEV','nm':'NUM','dt':'DEU',
    'js':'JOS','jz':'JDG','rt':'RUT','1sm':'1SA','2sm':'2SA',
    '1rs':'1KI','2rs':'2KI','1cr':'1CH','2cr':'2CH',
    'ed':'EZR','ne':'NEH','et':'EST','jo':'JOB','sl':'PSA',
    'pv':'PRO','ec':'ECC','ct':'SNG','is':'ISA',
    'jr':'JER','lm':'LAM','ez':'EZK','dn':'DAN','os':'HOS',
    'jl':'JOL','am':'AMO','ob':'OBA','jn':'JON','mq':'MIC','na':'NAM',
    'hc':'HAB','sf':'ZEP','ag':'HAG','zc':'ZEC','ml':'MAL',
    'mt':'MAT','mc':'MRK','lc':'LUK','joao':'JHN','at':'ACT','rm':'ROM',
    '1co':'1CO','2co':'2CO','gl':'GAL','ef':'EPH',
    'fp':'PHP','cl':'COL','1ts':'1TH','2ts':'2TH',
    '1tm':'1TI','2tm':'2TI','tt':'TIT','fm':'PHM','hb':'HEB',
    'tg':'JAS','1pe':'1PE','2pe':'2PE','1jo':'1JN','2jo':'2JN',
    '3jo':'3JN','jd':'JUD','ap':'REV'
};

// Mapeia códigos curtos do frontend → códigos usados pelo JSON do thiagobodruk
// O JSON do thiagobodruk usa os mesmos códigos curtos: gn, ex, lv, ..., ap
// Exceto: 'joao' precisa ser 'jo' no thiagobodruk
const bookMapGithub = {
    'gn':'gn','ex':'ex','lv':'lv','nm':'nm','dt':'dt',
    'js':'js','jz':'jz','rt':'rt','1sm':'1sm','2sm':'2sm',
    '1rs':'1rs','2rs':'2rs','1cr':'1cr','2cr':'2cr',
    'ed':'ed','ne':'ne','et':'et','jo':'jo','sl':'sl',
    'pv':'pv','ec':'ec','ct':'ct','is':'is',
    'jr':'jr','lm':'lm','ez':'ez','dn':'dn','os':'os',
    'jl':'jl','am':'am','ob':'ob','jn':'jn','mq':'mq','na':'na',
    'hc':'hc','sf':'sf','ag':'ag','zc':'zc','ml':'ml',
    'mt':'mt','mc':'mc','lc':'lc','joao':'jo','at':'at','rm':'rm',
    '1co':'1co','2co':'2co','gl':'gl','ef':'ef',
    'fp':'fp','cl':'cl','1ts':'1ts','2ts':'2ts',
    '1tm':'1tm','2tm':'2tm','tt':'tt','fm':'fm','hb':'hb',
    'tg':'tg','1pe':'1pe','2pe':'2pe','1jo':'1jo','2jo':'2jo',
    '3jo':'3jo','jd':'jd','ap':'ap'
};

// Nomes em português para exibir na referência
const bookNames = {
    'gn':'Gênesis','ex':'êxodo','lv':'Levítico','nm':'Números','dt':'Deuteronômio',
    'js':'Josué','jz':'Juízes','rt':'Rute','1sm':'1 Samuel','2sm':'2 Samuel',
    '1rs':'1 Reis','2rs':'2 Reis','1cr':'1 Crônicas','2cr':'2 Crônicas',
    'ed':'Esdras','ne':'Neemias','et':'Ester','jo':'Jó','sl':'Salmos',
    'pv':'Provérbios','ec':'Eclesiastes','ct':'Cantares','is':'Isaías',
    'jr':'Jeremias','lm':'Lamentações','ez':'Ezequiel','dn':'Daniel','os':'Oseias',
    'jl':'Joel','am':'Amós','ob':'Obadias','jn':'Jonas','mq':'Miqueias','na':'Naum',
    'hc':'Habacuque','sf':'Sofonias','ag':'Ageu','zc':'Zacarias','ml':'Malaquias',
    'mt':'Mateus','mc':'Marcos','lc':'Lucas','joao':'João','at':'Atos','rm':'Romanos',
    '1co':'1 Coríntios','2co':'2 Coríntios','gl':'Gálatas','ef':'Efésios',
    'fp':'Filipenses','cl':'Colossenses','1ts':'1 Tessalonicenses','2ts':'2 Tessalonicenses',
    '1tm':'1 Timóteo','2tm':'2 Timóteo','tt':'Tito','fm':'Filemom','hb':'Hebreus',
    'tg':'Tiago','1pe':'1 Pedro','2pe':'2 Pedro','1jo':'1 João','2jo':'2 João',
    '3jo':'3 João','jd':'Judas','ap':'Apocalipse'
};

// Carrega (ou pega do cache) uma versão completa do GitHub
async function carregarBibliaGithub(versionId) {
    // Se já está em cache, retorna direto
    if (bibleCache[versionId]) return bibleCache[versionId];

    // Se já está carregando, aguarda (evita múltiplos downloads simultâneos)
    if (bibleLoading[versionId]) {
        await bibleLoading[versionId];
        return bibleCache[versionId];
    }

    // Inicia download
    bibleLoading[versionId] = (async () => {
        try {
            const url = `https://raw.githubusercontent.com/thiagobodruk/biblia/master/json/${versionId}.json`;
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 30000); // 30s para baixar 4MB

            const response = await fetch(url, { signal: controller.signal });
            clearTimeout(timeout);

            if (!response.ok) {
                throw new Error(`GitHub retornou HTTP ${response.status}`);
            }

            const data = await response.json();
            // Estrutura: [{ abbrev: 'gn', chapters: [['v1','v2',...], ['v1',...]] }, ...]
            // Transforma em objeto indexado por abbrev para busca rápida
            const indexed = {};
            for (const book of data) {
                indexed[book.abbrev] = book.chapters;
            }

            bibleCache[versionId] = indexed;
            console.log(`✅ Bíblia ${versionId} carregada em cache (${data.length} livros)`);
            return indexed;
        } catch (error) {
            console.error(`❌ Erro ao baixar Bíblia ${versionId}:`, error.message);
            throw error;
        } finally {
            delete bibleLoading[versionId];
        }
    })();

    return await bibleLoading[versionId];
}

// Busca versículos usando a API bible.helloao.org (para por_bsl)
async function buscarBibliaHelloao(versionId, bookCode, chapterNum) {
    const bookId = bookMapHelloao[String(bookCode).toLowerCase()] || String(bookCode).toUpperCase();
    if (!bookId) return null;

    const url = `https://bible.helloao.org/api/${versionId}/${bookId}/${chapterNum}.json`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    const response = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);

    if (!response.ok) {
        const err = new Error(`API retornou ${response.status}`);
        err.status = response.status;
        throw err;
    }

    const data = await response.json();
    const content = data?.chapter?.content || [];
    const allVerses = [];

    for (const item of content) {
        if (item?.type === 'verse' && typeof item.number === 'number') {
            const parts = Array.isArray(item.content) ? item.content : [item.content];
            const text = parts
                .map(p => typeof p === 'string' ? p : (p?.text || ''))
                .join('')
                .trim();
            allVerses.push({ verse: item.number, text });
        }
    }

    return allVerses;
}

// Busca versículos usando o JSON do GitHub (para acf, nvi, aa)
async function buscarBibliaGithub(versionId, bookCode, chapterNum) {
    const githubBookCode = bookMapGithub[String(bookCode).toLowerCase()];
    if (!githubBookCode) return null;

    const biblia = await carregarBibliaGithub(versionId);
    const chapters = biblia[githubBookCode];
    if (!chapters) {
        const err = new Error(`Livro não encontrado: ${bookCode}`);
        err.status = 404;
        throw err;
    }

    // Capítulos são indexados a partir de 0 (capítulo 1 = index 0)
    const chapterIndex = chapterNum - 1;
    const versesArray = chapters[chapterIndex];
    if (!versesArray) {
        const err = new Error(`Capítulo ${chapterNum} não encontrado (livro tem ${chapters.length} capítulos)`);
        err.status = 404;
        throw err;
    }

    // Transforma array de strings em array de objetos { verse, text }
    return versesArray.map((text, index) => ({
        verse: index + 1,
        text: text.trim()
    }));
}

app.get('/api/bible', async (req, res) => {
    try {
        const { book, chapter, verse, version } = req.query;
        if (!book || !chapter) return res.status(400).json({ error: 'Livro e capítulo obrigatórios' });

        // Valida versão suportada
        const versionId = BIBLE_VERSIONS[String(version)] ? String(version) : 'por_bsl';
        const versionInfo = BIBLE_VERSIONS[versionId];
        const versionLabel = versionInfo.name;

        const bookName = bookNames[String(book).toLowerCase()] || book;
        const chapterNum = parseInt(chapter);
        const verseNum = verse ? parseInt(verse) : 0;

        if (isNaN(chapterNum) || chapterNum < 1) {
            return res.status(400).json({ error: 'Livro ou capítulo inválido' });
        }

        // Busca versículos conforme a fonte da versão
        let allVerses = null;
        try {
            if (versionInfo.source === 'helloao') {
                allVerses = await buscarBibliaHelloao(versionId, book, chapterNum);
            } else if (versionInfo.source === 'github') {
                allVerses = await buscarBibliaGithub(versionId, book, chapterNum);
            }
        } catch (err) {
            if (err.status === 404) {
                return res.status(404).json({
                    error: `Capítulo não encontrado: ${bookName} ${chapterNum} na versão ${versionLabel}.`,
                    hint: 'Tente outra versão no seletor acima.'
                });
            }
            if (err.name === 'AbortError') {
                return res.status(504).json({ error: 'A versão demorou para carregar. Tente novamente em alguns segundos.' });
            }
            throw err;
        }

        if (!allVerses || allVerses.length === 0) {
            return res.status(404).json({
                error: `Nenhum versículo encontrado para ${bookName} ${chapterNum} na versão ${versionLabel}.`,
                hint: 'Tente outra versão no seletor acima.'
            });
        }

        // Filtra versículo específico se solicitado
        const filteredVerses = verseNum > 0
            ? allVerses.filter(v => v.verse === verseNum)
            : allVerses;

        if (verseNum > 0 && filteredVerses.length === 0) {
            return res.status(404).json({
                error: `Versículo ${verseNum} não encontrado em ${bookName} ${chapterNum}. O capítulo tem ${allVerses.length} versículos.`
            });
        }

        const reference = verseNum > 0
            ? `${bookName} ${chapterNum}:${verseNum}`
            : `${bookName} ${chapterNum}`;

        res.json({
            reference,
            verses: filteredVerses,
            text: filteredVerses.map(v => v.text).join(' '),
            translation: versionLabel,
            translation_id: versionId,
            book_name: bookName,
            chapter: chapterNum,
            total_verses: allVerses.length
        });
    } catch (error) {
        console.error('❌ Erro bíblia:', error.message);
        if (error.name === 'AbortError') {
            return res.status(504).json({ error: 'A Bíblia demorou demais para responder. Tente de novo.' });
        }
        res.status(500).json({ error: error.message || 'Erro ao buscar' });
    }
});

// Endpoint que lista as versões disponíveis (para o frontend descobrir dinamicamente)
app.get('/api/bible/versions', (req, res) => {
    res.json({
        versions: Object.entries(BIBLE_VERSIONS).map(([id, info]) => ({
            id,
            name: info.name
        }))
    });
});

// ============================================
// ===== TRELLO / KANBAN =====
// ============================================
app.get('/api/trello', auth, async (req, res) => {
    try {
        const cards = await sql`
            SELECT * FROM trello_cards ORDER BY
                CASE status WHEN 'todo' THEN 0 WHEN 'progress' THEN 1 WHEN 'review' THEN 2 WHEN 'done' THEN 3 ELSE 4 END,
                position ASC, created_at DESC
        `;
        res.json(cards);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/trello', auth, async (req, res) => {
    try {
        const { title, description, status, priority, due_date } = req.body;
        if (!title || !title.trim()) return res.status(400).json({ error: 'Título é obrigatório' });
        const validStatus = ['todo','progress','review','done'].includes(status) ? status : 'todo';
        const validPriority = ['low','medium','high'].includes(priority) ? priority : 'medium';
        const result = await sql`
            INSERT INTO trello_cards (title, description, status, priority, due_date, created_by)
            VALUES (${title.trim()}, ${description || ''}, ${validStatus}, ${validPriority}, ${due_date || null}, ${req.user.id})
            RETURNING *
        `;
        res.status(201).json(result[0]);
    } catch (error) {
        console.error('❌ Erro criar trello card:', error);
        res.status(500).json({ error: error.message });
    }
});

app.put('/api/trello/:id', auth, async (req, res) => {
    try {
        const { title, description, status, priority, due_date } = req.body;
        const validStatus = ['todo','progress','review','done'].includes(status) ? status : 'todo';
        const validPriority = ['low','medium','high'].includes(priority) ? priority : 'medium';
        const result = await sql`
            UPDATE trello_cards
            SET title = COALESCE(${title || null}, title),
                description = COALESCE(${description || null}, description),
                status = ${validStatus},
                priority = ${validPriority},
                due_date = ${due_date || null},
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ${req.params.id}
            RETURNING *
        `;
        if (result.length === 0) return res.status(404).json({ error: 'Card não encontrado' });
        res.json(result[0]);
    } catch (error) {
        console.error('❌ Erro atualizar trello card:', error);
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/trello/:id', auth, async (req, res) => {
    try {
        await sql`DELETE FROM trello_cards WHERE id = ${req.params.id}`;
        res.json({ message: 'Card excluído' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== MÚSICAS =====
// ============================================

app.post('/api/songs', auth, async (req, res) => {
    try {
        const { title, artist, key, lyrics, youtube_url, department_id } = req.body;
        if (!title) return res.status(400).json({ error: 'Título é obrigatório' });

        const result = await sql`
            INSERT INTO songs (title, artist, key, lyrics, youtube_url, department_id, created_by)
            VALUES (${title}, ${artist || ''}, ${key || 'C'}, ${lyrics || ''}, ${youtube_url || ''}, ${department_id || null}, ${req.user.id})
            RETURNING *
        `;
        res.status(201).json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/songs', auth, async (req, res) => {
    try {
        const { department_id } = req.query;
        let songs;
        if (department_id) {
            songs = await sql`
                SELECT * FROM songs WHERE department_id = ${department_id} ORDER BY title
            `;
        } else {
            songs = await sql`SELECT * FROM songs ORDER BY title`;
        }
        res.json(songs);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/songs/:id', auth, async (req, res) => {
    try {
        await sql`DELETE FROM songs WHERE id = ${req.params.id}`;
        res.json({ message: 'Música removida' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== DISPONIBILIDADE =====
// ============================================

app.post('/api/availability', auth, async (req, res) => {
    try {
        const { user_id, date, department_id } = req.body;
        if (!user_id || !date) {
            return res.status(400).json({ error: 'user_id e date são obrigatórios' });
        }

        const result = await sql`
            INSERT INTO availability (user_id, date, department_id)
            VALUES (${user_id}, ${date}, ${department_id || null})
            ON CONFLICT (user_id, date) DO UPDATE SET department_id = ${department_id || null}
            RETURNING *
        `;

        // Notifica os líderes do departamento sobre nova disponibilidade
        if (department_id) {
            try {
                const userRow = await sql`SELECT name FROM users WHERE id = ${user_id}`;
                const userName = userRow[0]?.name || 'Voluntário';
                const dataFormatada = new Date(date + 'T00:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: 'long' });
                enviarPushParaLideresDepartamento(department_id,
                    '📅 Nova Disponibilidade',
                    `${userName} marcou que pode ser escalado em ${dataFormatada}`,
                    { url: '/departamento', section: 'disponibilidade' }
                ).catch(() => {});
            } catch (e) {}
        }

        res.status(201).json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/availability/:userId', auth, async (req, res) => {
    try {
        const result = await sql`
            SELECT * FROM availability WHERE user_id = ${req.params.userId} ORDER BY date ASC
        `;
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/availability/date/:date/department/:departmentId', auth, async (req, res) => {
    try {
        const { date, departmentId } = req.params;

        const result = await sql`
            SELECT u.id, u.name, u.email, u.phone, u.role, u.is_leader,
                   dm.role as member_role
            FROM availability a
            JOIN users u ON a.user_id = u.id
            LEFT JOIN department_members dm ON u.id = dm.user_id AND dm.department_id = ${departmentId}
            WHERE a.date = ${date}
            AND (a.department_id = ${departmentId} OR a.department_id IS NULL)
            ORDER BY u.name
        `;
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/availability/:id', auth, async (req, res) => {
    try {
        await sql`DELETE FROM availability WHERE id = ${req.params.id}`;
        res.json({ message: 'Disponibilidade removida' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== ESCALAS =====
// ============================================

app.post('/api/worship-scales', auth, async (req, res) => {
    try {
        const { department_id, event_date, leader_id, minister_id, songs, song_ids, palette, rehearsal, musicians } = req.body;
        if (!department_id || !event_date) {
            return res.status(400).json({ error: 'department_id e event_date são obrigatórios' });
        }

        const songsJson = JSON.stringify(Array.isArray(songs) ? songs : []);
        const songIdsJson = JSON.stringify(Array.isArray(song_ids) ? song_ids : []);
        const musicianIdsJson = JSON.stringify(Array.isArray(musicians) ? musicians : []);

        const result = await sql`
            INSERT INTO worship_scales (department_id, event_date, leader_id, minister_id, songs, song_ids, palette, rehearsal, musician_ids)
            VALUES (${department_id}, ${event_date}, ${leader_id || null}, ${minister_id || null},
                ${songsJson}::jsonb, ${songIdsJson}::jsonb, ${palette || ''}, ${rehearsal || false}, ${musicianIdsJson}::jsonb)
            RETURNING *
        `;

        const escala = result[0];

        // ===== Envia email para todos os escalados =====
        // Busca dados completos (nomes e emails) do líder, ministro e músicos
        try {
            // Busca nome do líder (que criou a escala)
            let leaderName = null;
            if (leader_id) {
                const leaderData = await sql`SELECT name, email FROM users WHERE id = ${leader_id}`;
                if (leaderData.length > 0) leaderName = leaderData[0].name;
            }

            // Busca nome do ministro
            let ministerName = null;
            if (minister_id) {
                const ministerData = await sql`SELECT name, email FROM users WHERE id = ${minister_id}`;
                if (ministerData.length > 0) {
                    ministerName = ministerData[0].name;
                    // Adiciona o email do ministro no objeto da escala
                    escala.minister_name = ministerName;
                    escala.minister_email = ministerData[0].email;
                }
            }

            // Busca todos os membros escalados (líder + ministro + músicos)
            const idsEscalados = [leader_id, minister_id, ...musicians].filter(Boolean);
            const membrosEscalados = idsEscalados.length > 0
                ? await sql`SELECT id, name, email FROM users WHERE id = ANY(${idsEscalados})`
                : [];

            // Busca nome do departamento
            let departamentoNome = 'Departamento';
            try {
                const dept = await sql`SELECT name FROM departments WHERE id = ${department_id}`;
                if (dept.length > 0) departamentoNome = dept[0].name;
            } catch {}

            // Garantir que leader_name está no objeto
            escala.leader_name = leaderName;

            // Dispara envio de emails (não bloqueia a resposta)
            enviarEmailEscalaEquipe({
                membros: membrosEscalados,
                escala,
                departamento: departamentoNome,
                leaderName
            }).then(resultado => {
                console.log(`📧 Emails de escala enviados: ${resultado.enviados}/${membrosEscalados.length}`);
            }).catch(err => {
                console.error('❌ Erro ao enviar emails de escala:', err.message);
            });

            // ===== Notificações PUSH para cada voluntário escalado =====
            try {
                const eventDate = new Date(event_date);
                const dataCurta = eventDate.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long' });
                const horaCurta = eventDate.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

                // Envia push pra cada membro escalado (exceto o líder que criou)
                membrosEscalados.forEach(membro => {
                    if (membro.id === leader_id) return; // não notifica quem criou
                    let papel = 'Equipe';
                    if (minister_id === membro.id) papel = 'Ministro';
                    else if (Array.isArray(musicians) && musicians.includes(membro.id)) papel = 'Músico';
                    enviarPushParaUsuario(membro.id,
                        '🎵 Você foi escalado!',
                        `${papel} · ${dataCurta} às ${horaCurta} · ${departamentoNome}`,
                        { url: '/departamento', section: 'minhas-escalas' }
                    ).catch(() => {});
                });
            } catch (pushErr) {
                console.error('⚠️ Erro ao enviar push de escala:', pushErr.message);
            }
        } catch (emailErr) {
            console.error('⚠️ Erro ao preparar emails de escala:', emailErr.message);
        }

        res.status(201).json(escala);
    } catch (error) {
        console.error('❌ Erro ao criar escala:', error);
        res.status(500).json({ error: error.message });
    }
});

// Rota para reenviar emails de uma escala existente (útil se algum email falhou)
app.post('/api/worship-scales/:id/resend-emails', auth, async (req, res) => {
    try {
        const scaleId = req.params.id;

        // Busca escala
        const scales = await sql`
            SELECT ws.*, u1.name as leader_name, u2.name as minister_name
            FROM worship_scales ws
            LEFT JOIN users u1 ON ws.leader_id = u1.id
            LEFT JOIN users u2 ON ws.minister_id = u2.id
            WHERE ws.id = ${scaleId}
        `;
        if (scales.length === 0) return res.status(404).json({ error: 'Escala não encontrada' });
        const escala = scales[0];

        // Busca nome do departamento
        let departamentoNome = 'Departamento';
        try {
            const dept = await sql`SELECT name FROM departments WHERE id = ${escala.department_id}`;
            if (dept.length > 0) departamentoNome = dept[0].name;
        } catch {}

        // IDs escalados
        let musicianIds = [];
        try {
            musicianIds = typeof escala.musician_ids === 'string'
                ? JSON.parse(escala.musician_ids)
                : (Array.isArray(escala.musician_ids) ? escala.musician_ids : []);
        } catch {}

        const idsEscalados = [escala.leader_id, escala.minister_id, ...musicianIds].filter(Boolean);
        const membrosEscalados = idsEscalados.length > 0
            ? await sql`SELECT id, name, email FROM users WHERE id = ANY(${idsEscalados})`
            : [];

        const resultado = await enviarEmailEscalaEquipe({
            membros: membrosEscalados,
            escala,
            departamento: departamentoNome,
            leaderName: escala.leader_name
        });

        res.json({
            message: `${resultado.enviados} email(s) enviados com sucesso!`,
            enviados: resultado.enviados,
            falhas: resultado.falhas
        });
    } catch (error) {
        console.error('❌ Erro ao reenviar emails:', error);
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/worship-scales', auth, async (req, res) => {
    try {
        const { department_id } = req.query;
        let query = `
            SELECT ws.*, u1.name as leader_name, u2.name as minister_name
            FROM worship_scales ws
            LEFT JOIN users u1 ON ws.leader_id = u1.id
            LEFT JOIN users u2 ON ws.minister_id = u2.id
        `;
        if (department_id) {
            query += ` WHERE ws.department_id = ${department_id}`;
        }
        query += ` ORDER BY ws.event_date DESC`;
        const scales = await sql(query);
        res.json(scales);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/worship-scales/member/:userId', auth, async (req, res) => {
    try {
        const scales = await sql`
            SELECT ws.*, u1.name as leader_name, u2.name as minister_name
            FROM worship_scales ws
            LEFT JOIN users u1 ON ws.leader_id = u1.id
            LEFT JOIN users u2 ON ws.minister_id = u2.id
            WHERE ws.leader_id = ${req.params.userId} 
               OR ws.minister_id = ${req.params.userId}
               OR ws.musician_ids::text LIKE ${'%' + req.params.userId + '%'}
            ORDER BY ws.event_date DESC
        `;
        res.json(scales);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/worship-scales/:id/details', auth, async (req, res) => {
    try {
        const scale = await sql`
            SELECT ws.*, u1.name as leader_name, u2.name as minister_name
            FROM worship_scales ws
            LEFT JOIN users u1 ON ws.leader_id = u1.id
            LEFT JOIN users u2 ON ws.minister_id = u2.id
            WHERE ws.id = ${req.params.id}
        `;
        if (scale.length === 0) return res.status(404).json({ error: 'Escala não encontrada' });

        const s = scale[0];

        let songIds = [];
        try { songIds = typeof s.song_ids === 'string' ? JSON.parse(s.song_ids) : (s.song_ids || []); }
        catch { songIds = []; }

        let songsDetails = [];
        if (songIds.length > 0) {
            songsDetails = await sql`
                SELECT id, title, artist, key, lyrics, youtube_url FROM songs WHERE id = ANY(${songIds})
            `;
        }

        let musicianIds = [];
        try { musicianIds = typeof s.musician_ids === 'string' ? JSON.parse(s.musician_ids) : (s.musician_ids || []); }
        catch { musicianIds = []; }

        let musiciansDetails = [];
        if (musicianIds.length > 0) {
            musiciansDetails = await sql`
                SELECT id, name, role FROM users WHERE id = ANY(${musicianIds})
            `;
        }

        res.json({ ...s, songs: songsDetails, musicians: musiciansDetails });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.put('/api/worship-scales/:id/songs', auth, async (req, res) => {
    try {
        const { songs, song_ids } = req.body;
        const songsJson = JSON.stringify(Array.isArray(songs) ? songs : []);
        const songIdsJson = JSON.stringify(Array.isArray(song_ids) ? song_ids : []);
        const result = await sql`
            UPDATE worship_scales 
            SET songs = ${songsJson}::jsonb, song_ids = ${songIdsJson}::jsonb
            WHERE id = ${req.params.id}
            RETURNING *
        `;
        if (result.length === 0) return res.status(404).json({ error: 'Escala não encontrada' });

        const escala = result[0];

        // ===== Notifica todos os escalados que as músicas foram adicionadas =====
        // Busca dados completos da escala (nomes + IDs do líder, ministro e músicos)
        try {
            const scaleRows = await sql`
                SELECT ws.*, u1.name as leader_name, u2.name as minister_name, u2.email as minister_email
                FROM worship_scales ws
                LEFT JOIN users u1 ON ws.leader_id = u1.id
                LEFT JOIN users u2 ON ws.minister_id = u2.id
                WHERE ws.id = ${escala.id}
            `;
            const fullScale = scaleRows[0];

            // Busca departamento
            let deptName = 'Departamento';
            try {
                const dept = await sql`SELECT name FROM departments WHERE id = ${fullScale.department_id}`;
                if (dept.length > 0) deptName = dept[0].name;
            } catch {}

            // Lista de músicas (array de strings ou objetos)
            const songsList = Array.isArray(songs) ? songs : [];

            // IDs escalados
            let musicianIds = [];
            try {
                musicianIds = typeof fullScale.musician_ids === 'string'
                    ? JSON.parse(fullScale.musician_ids)
                    : (Array.isArray(fullScale.musician_ids) ? fullScale.musician_ids : []);
            } catch {}

            const idsEscalados = [fullScale.leader_id, fullScale.minister_id, ...musicianIds].filter(Boolean);

            // Busca dados completos dos escalados (nome + email)
            const membrosEscalados = idsEscalados.length > 0
                ? await sql`SELECT id, name, email FROM users WHERE id = ANY(${idsEscalados})`
                : [];

            // Data formatada
            const eventDate = new Date(fullScale.event_date);
            const dataCurta = eventDate.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long' });
            const horaCurta = eventDate.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

            // Formata lista de músicas pra push (primeiras 3)
            const songsPreview = songsList.slice(0, 3).map(s => typeof s === 'string' ? s : (s.title || s)).join(', ');
            const songsLabel = songsList.length === 0
                ? 'Músicas removidas da escala'
                : `${songsList.length} música(s) adicionada(s)${songsPreview ? ': ' + songsPreview : ''}`;

            // ===== Envia PUSH pra todos os escalados (exceto quem adicionou as músicas) =====
            membrosEscalados.forEach(membro => {
                if (membro.id === req.user.id) return; // não notifica quem fez a ação
                enviarPushParaUsuario(membro.id,
                    '🎵 Músicas na escala!',
                    `${songsLabel} · ${dataCurta} às ${horaCurta} · ${deptName}`,
                    { url: '/departamento', section: 'minhas-escalas', scale_id: escala.id }
                ).catch(() => {});
            });

            // ===== Envia EMAIL pra todos os escalados com a lista completa de músicas =====
            if (transporter && songsList.length > 0) {
                const eventDateFull = new Date(fullScale.event_date);
                const dataFormatada = eventDateFull.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
                const horaFormatada = eventDateFull.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

                // Equipe do dia
                const equipeList = [];
                if (fullScale.leader_name) equipeList.push({ nome: fullScale.leader_name, papel: '👑 Líder' });
                if (fullScale.minister_name) equipeList.push({ nome: fullScale.minister_name, papel: '🎤 Ministro' });
                for (const mid of musicianIds) {
                    const m = membrosEscalados.find(mu => mu.id === mid);
                    if (m) equipeList.push({ nome: m.name, papel: '🎸 Músico', email: m.email });
                }

                const emailsEnviados = new Set();
                for (const membro of membrosEscalados) {
                    const email = membro.email;
                    if (!email || !email.includes('@')) continue;
                    if (emailsEnviados.has(email)) continue;
                    emailsEnviados.add(email);

                    const html = `
                    <!DOCTYPE html>
                    <html>
                    <head>
                        <meta charset="UTF-8">
                        <style>
                            body { font-family: 'Segoe UI', Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #333; background: #f5f7fa; }
                            .container { background: #fff; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 20px rgba(0,0,0,0.08); }
                            .header { background: linear-gradient(135deg, #0D47A1, #1565C0); color: #fff; padding: 30px; text-align: center; }
                            .header h1 { margin: 0; font-size: 24px; }
                            .header p { margin: 8px 0 0; opacity: 0.9; font-size: 13px; }
                            .content { padding: 30px; }
                            .songs-box { background: #e3f2fd; border-radius: 12px; padding: 20px; margin: 20px 0; border-left: 4px solid #0D47A1; }
                            .songs-list { list-style: none; padding: 0; margin: 0; }
                            .songs-list li { background: #fff; padding: 10px 14px; border-radius: 8px; margin-bottom: 6px; font-size: 14px; border-left: 3px solid #0D47A1; }
                            .info-row { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid #eee; }
                            .team-list { list-style: none; padding: 0; margin: 0; }
                            .team-list li { padding: 6px 14px; margin-bottom: 4px; font-size: 14px; background: #f8fafc; border-radius: 6px; }
                            .footer { text-align: center; padding: 20px; background: #f8f9fa; font-size: 12px; color: #888; }
                        </style>
                    </head>
                    <body>
                        <div class="container">
                            <div class="header">
                                <h1>🎵 Músicas Adicionadas</h1>
                                <p>${deptName} - NJ Cabuçu</p>
                            </div>
                            <div class="content">
                                <p>Olá, <strong>${membro.name}</strong>!</p>
                                <p>As músicas para o próximo culto foram definidas. Confira abaixo:</p>
                                <div class="songs-box">
                                    <strong style="color: #0D47A1; display: block; margin-bottom: 10px;">🎶 Músicas da Escala</strong>
                                    <ul class="songs-list">
                                        ${songsList.map(s => `<li>${typeof s === 'string' ? s : (s.title || s)}</li>`).join('')}
                                    </ul>
                                </div>
                                <div class="info-row"><span style="font-weight: 600;">📅 Data</span><span>${dataFormatada}</span></div>
                                <div class="info-row"><span style="font-weight: 600;">🕐 Hora</span><span>${horaFormatada}</span></div>
                                ${fullScale.leader_name ? `<div class="info-row"><span style="font-weight: 600;">👑 Líder</span><span>${fullScale.leader_name}</span></div>` : ''}
                                ${fullScale.minister_name ? `<div class="info-row"><span style="font-weight: 600;">🎤 Ministro</span><span>${fullScale.minister_name}</span></div>` : ''}
                                ${fullScale.palette ? `<div class="info-row"><span style="font-weight: 600;">🎨 Paleta</span><span>${fullScale.palette}</span></div>` : ''}
                                ${fullScale.rehearsal ? '<div style="color: #16a34a; font-weight: 700; margin-top: 10px;"><i class="fas fa-microphone"></i> COM ENSAIO</div>' : ''}
                                ${equipeList.length > 0 ? `
                                    <div style="font-weight: 700; color: #0D47A1; margin: 20px 0 10px; padding-bottom: 8px; border-bottom: 2px solid #e3f2fd;">👥 Equipe do Dia</div>
                                    <ul class="team-list">
                                        ${equipeList.map(e => `<li><strong>${e.papel}</strong> - ${e.nome}</li>`).join('')}
                                    </ul>
                                ` : ''}
                            </div>
                            <div class="footer">
                                <p>NJ Cabuçu - Igreja Nova Jerusalém</p>
                                <p>Este é um email automático.</p>
                            </div>
                        </div>
                    </body>
                    </html>
                    `;

                    transporter.sendMail({
                        from: `"NJ Cabuçu" <${process.env.EMAIL_USER}>`,
                        to: email,
                        subject: `🎵 Músicas definidas — ${dataFormatada.split(',')[0]} às ${horaFormatada}`,
                        html: html
                    }).then(() => {
                        console.log(`📧 Email de músicas enviado para ${email}`);
                    }).catch(err => {
                        console.error(`❌ Erro email músicas ${email}:`, err.message);
                    });
                }
            }

            console.log(`🔔 Notificações de músicas enviadas para ${membrosEscalados.length - 1} escalado(s)`);
        } catch (notifErr) {
            console.error('⚠️ Erro ao notificar músicas:', notifErr.message);
        }

        res.json(result[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.get('/api/worship-scales/:id/share', auth, async (req, res) => {
    try {
        const scale = await sql`
            SELECT ws.*, u1.name as leader_name, u2.name as minister_name
            FROM worship_scales ws
            LEFT JOIN users u1 ON ws.leader_id = u1.id
            LEFT JOIN users u2 ON ws.minister_id = u2.id
            WHERE ws.id = ${req.params.id}
        `;
        if (scale.length === 0) return res.status(404).json({ error: 'Escala não encontrada' });

        const s = scale[0];
        const eventDate = new Date(s.event_date);

        let songsList = [];
        try { songsList = typeof s.songs === 'string' ? JSON.parse(s.songs) : (s.songs || []); }
        catch { songsList = []; }

        const message = `🎵 *ESCALA DE LOUVOR* 🎵

📅 *Data:* ${eventDate.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })} às ${eventDate.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}

👤 *Líder:* ${s.leader_name || 'Não definido'}
🎤 *Ministro:* ${s.minister_name || 'Não definido'}

🎶 *Músicas:*
${songsList.map((m, i) => `${i + 1}. ${m}`).join('\n') || 'Nenhuma'}

🎨 *Paleta:* ${s.palette || 'Não definida'}
${s.rehearsal ? '🎙️ *COM ENSAIO*' : ''}

_Deus abençoe!_ 🙏`;

        const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(message)}`;
        res.json({ whatsapp_url: whatsappUrl, message });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.delete('/api/worship-scales/:id', auth, async (req, res) => {
    try {
        await sql`DELETE FROM worship_scales WHERE id = ${req.params.id}`;
        res.json({ message: 'Escala removida' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== YOUTUBE =====
// ============================================

app.get('/api/youtube-search', auth, async (req, res) => {
    try {
        const { query } = req.query;
        if (!query) return res.status(400).json({ error: 'Query é obrigatória' });

        const YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY;

        // ===== Tenta API oficial primeiro =====
        if (YOUTUBE_API_KEY) {
            try {
                const response = await fetch(
                    `https://www.googleapis.com/youtube/v3/search?part=snippet&maxResults=12&q=${encodeURIComponent(query)}&type=video&key=${YOUTUBE_API_KEY}`
                );
                if (response.ok) {
                    const data = await response.json();
                    const results = (data.items || []).map(item => ({
                        videoId: item.id.videoId,
                        title: item.snippet.title,
                        channel: item.snippet.channelTitle,
                        thumbnail: item.snippet.thumbnails?.medium?.url || item.snippet.thumbnails?.default?.url,
                        duration: ''
                    })).filter(v => v.videoId);
                    if (results.length > 0) {
                        return res.json({ results, source: 'youtube_api' });
                    }
                }
            } catch (e) {
                console.log('⚠️ YouTube API falhou, usando scraping:', e.message);
            }
        }

        // ===== FALLBACK: Scraping direto do YouTube (sem API key) =====
        // Funciona fazendo parse do HTML retornado pelo YouTube.
        const results = await scrapeYoutubeSearch(query);
        res.json({ results, source: 'scraping' });
    } catch (error) {
        console.error('❌ Erro YouTube search:', error.message);
        res.status(500).json({ error: error.message });
    }
});

// Função auxiliar: faz scraping da página de busca do YouTube
async function scrapeYoutubeSearch(query) {
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    const response = await fetch(url, {
        signal: controller.signal,
        headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
            'Accept': 'text/html,application/xhtml+xml'
        }
    });
    clearTimeout(timeout);

    if (!response.ok) {
        throw new Error(`YouTube retornou HTTP ${response.status}`);
    }

    const html = await response.text();
    return parseYouTubeHtml(html);
}

// Parser do HTML do YouTube - extrai vídeo, título e canal
function parseYouTubeHtml(html) {
    const results = [];
    const seen = new Set();

    // Estratégia: encontrar cada ocorrência de "videoId" no HTML
    // e pegar um contexto ao redor para extrair título e canal
    const videoIdMatches = [...html.matchAll(/"videoId":"([a-zA-Z0-9_-]{11})"/g)];

    for (const vm of videoIdMatches) {
        const videoId = vm[1];
        if (seen.has(videoId)) continue;

        // Pega contexto ao redor do videoId para buscar título e canal
        const start = Math.max(0, vm.index - 500);
        const end = Math.min(html.length, vm.index + 5000);
        const context = html.substring(start, end);

        // Extrai título (vários formatos possíveis)
        let title = '';
        const titleMatch1 = context.match(/"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/);
        const titleMatch2 = context.match(/"simpleText":"((?:[^"\\]|\\.)*)"/);
        if (titleMatch1) {
            title = titleMatch1[1];
        } else if (titleMatch2) {
            title = titleMatch2[1];
        }
        if (title) {
            title = title.replace(/\\u0026/g, '&')
                         .replace(/\\"/g, '"')
                         .replace(/\\n/g, ' ')
                         .replace(/\\'/g, "'")
                         .trim();
        }

        // Extrai canal
        let channel = '';
        const channelMatch = context.match(/"(?:longBylineText|ownerText|channelName|shortBylineText)":\{[^}]*?"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/);
        if (channelMatch) {
            channel = channelMatch[1].replace(/\\u0026/g, '&').replace(/\\"/g, '"').trim();
        }
        // Fallback: simpleText
        if (!channel) {
            const channelSimple = context.match(/"(?:longBylineText|ownerText|shortBylineText)":\{"simpleText":"((?:[^"\\]|\\.)*)"/);
            if (channelSimple) {
                channel = channelSimple[1].replace(/\\u0026/g, '&').replace(/\\"/g, '"').trim();
            }
        }

        // Só adiciona se tiver título (ignora videoIds sem título = não são vídeos principais)
        if (title && title.length > 0) {
            seen.add(videoId);
            results.push({
                videoId,
                title,
                channel,
                thumbnail: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
                duration: ''
            });
            if (results.length >= 12) break;
        }
    }

    return results;
}

app.post('/api/youtube-song', auth, async (req, res) => {
    try {
        const { url } = req.body;
        const youtubeRegex = /(?:youtube\.com\/watch\?v=|youtu\.be\/)([^&\?]+)/;
        const match = url.match(youtubeRegex);
        if (!match) return res.status(400).json({ error: 'Link do YouTube inválido' });

        const videoId = match[1];
        res.json({
            video_id: videoId,
            embed_url: `https://www.youtube.com/embed/${videoId}`,
            watch_url: `https://www.youtube.com/watch?v=${videoId}`
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== TRANSPOSIÇÃO =====
// ============================================

app.post('/api/transpose-chord', auth, async (req, res) => {
    try {
        const { lyrics, fromKey, toKey } = req.body;
        if (!lyrics || !fromKey || !toKey) {
            return res.status(400).json({ error: 'Dados incompletos' });
        }
        const transposed = transposeChords(lyrics, fromKey, toKey);
        res.json({ transposed });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

function transposeChords(lyrics, fromKey, toKey) {
    const chordMap = {
        'C': 0, 'C#': 1, 'Db': 1, 'D': 2, 'D#': 3, 'Eb': 3,
        'E': 4, 'F': 5, 'F#': 6, 'Gb': 6, 'G': 7, 'G#': 8,
        'Ab': 8, 'A': 9, 'A#': 10, 'Bb': 10, 'B': 11
    };
    const chordNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    const from = chordMap[fromKey];
    const to = chordMap[toKey];
    if (from === undefined || to === undefined) return lyrics;
    const diff = (to - from + 12) % 12;
    const chordRegex = /([A-G][#b]?)(maj|m|min|dim|aug|sus|add|\d|\(|\)|)?/g;
    return lyrics.replace(chordRegex, (match, chord, suffix) => {
        const baseIndex = chordMap[chord];
        if (baseIndex === undefined) return match;
        const newIndex = (baseIndex + diff) % 12;
        const newChord = chordNames[newIndex];
        return newChord + (suffix || '');
    });
}

// ============================================
// ===== PDF INSCRIÇÃO =====
// ============================================

app.get('/api/registration-pdf/:id', async (req, res) => {
    try {
        const reg = await sql`SELECT * FROM registrations WHERE id = ${req.params.id}`;
        if (reg.length === 0) return res.status(404).json({ error: 'Não encontrado' });

        const html = `
        <!DOCTYPE html>
        <html>
        <head><meta charset="UTF-8"><title>Comprovante</title></head>
        <body style="font-family:Arial;max-width:600px;margin:2rem auto;padding:2rem;">
            <h1 style="color:#0D47A1;">🙏 NJ Cabuçu</h1>
            <h2>Comprovante de Inscrição</h2>
            <p><strong>Protocolo:</strong> #${String(reg[0].id).padStart(6, '0')}</p>
            <p><strong>Nome:</strong> ${reg[0].name}</p>
            <p><strong>Email:</strong> ${reg[0].email || '-'}</p>
            <p><strong>Telefone:</strong> ${reg[0].phone || '-'}</p>
            ${reg[0].event_name ? `<p><strong>Evento:</strong> ${reg[0].event_name}</p>` : ''}
            ${reg[0].department_name ? `<p><strong>Departamento:</strong> ${reg[0].department_name}</p>` : ''}
            <p><strong>Status:</strong> ${reg[0].status === 'approved' ? '✅ Confirmado' : '⏳ Pendente'}</p>
            <hr>
            <p style="color:#888;font-size:0.8rem;">NJ Cabuçu - João 8:32</p>
        </body>
        </html>
        `;
        res.setHeader('Content-Type', 'text/html');
        res.send(html);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== MERCADO PAGO =====
// ============================================

app.post('/api/create-pix-payment', async (req, res) => {
    try {
        const { amount, description, email, name, phone, cpf } = req.body;

        if (!process.env.MP_ACCESS_TOKEN || !PaymentService) {
            return res.status(500).json({ error: 'Mercado Pago não configurado' });
        }

        const valor = parseFloat(amount);
        if (isNaN(valor) || valor <= 0) return res.status(400).json({ error: 'Valor inválido' });

        const externalReference = `NJ-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;

        const payment = await PaymentService.create({
            body: {
                transaction_amount: valor,
                description: description || 'Pagamento NJ Cabuçu',
                payment_method_id: 'pix',
                payer: {
                    email: email || 'cliente@email.com',
                    first_name: name || 'Cliente',
                    phone: { number: phone || '' },
                    identification: { type: 'CPF', number: cpf || '12345678909' }
                },
                external_reference: externalReference,
                notification_url: `${process.env.PUBLIC_URL || 'https://igrejanjcabucurj.vercel.app'}/api/webhook`
            }
        });

        const paymentLink = payment.point_of_interaction?.transaction_data?.ticket_url ||
                           `https://www.mercadopago.com.br/payments/${payment.id}`;

        res.json({
            payment_id: payment.id,
            status: payment.status,
            payment_link: paymentLink,
            external_reference: externalReference,
            qr_code: payment.point_of_interaction?.transaction_data?.qr_code || '',
            qr_code_base64: payment.point_of_interaction?.transaction_data?.qr_code_base64 || ''
        });
    } catch (error) {
        console.error('❌ Erro MP PIX:', error);
        res.status(500).json({ error: 'Erro: ' + error.message });
    }
});

app.post('/api/create-card-payment-fallback', async (req, res) => {
    try {
        const { amount, description, email, name, phone, cpf, card_number, card_expiry, card_cvv, installments } = req.body;

        if (!process.env.MP_ACCESS_TOKEN || !PaymentService) {
            return res.status(500).json({ error: 'Mercado Pago não configurado' });
        }

        const valor = parseFloat(amount);
        if (isNaN(valor) || valor <= 0) return res.status(400).json({ error: 'Valor inválido' });

        const tokenResponse = await fetch('https://api.mercadopago.com/v1/card_tokens', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${process.env.MP_ACCESS_TOKEN}`
            },
            body: JSON.stringify({
                card_number: card_number.replace(/\s/g, ''),
                expiration_month: parseInt(card_expiry.split('/')[0]),
                expiration_year: parseInt('20' + card_expiry.split('/')[1]),
                security_code: card_cvv,
                cardholder: {
                    name: name || 'Cliente',
                    identification: { type: 'CPF', number: cpf || '12345678909' }
                }
            })
        });

        const tokenResult = await tokenResponse.json();

        const payment = await PaymentService.create({
            body: {
                transaction_amount: valor,
                description: description || 'Pagamento NJ Cabuçu',
                payment_method_id: 'credit_card',
                installments: parseInt(installments) || 1,
                token: tokenResult.id || 'test_token',
                payer: {
                    email: email || 'cliente@email.com',
                    first_name: name || 'Cliente',
                    phone: { number: phone || '' },
                    identification: { type: 'CPF', number: cpf || '12345678909' }
                },
                external_reference: `NJ-${Date.now()}`,
                notification_url: `${process.env.PUBLIC_URL || 'https://igrejanjcabucurj.vercel.app'}/api/webhook`
            }
        });

        res.json({
            payment_id: payment.id,
            status: payment.status,
            status_detail: payment.status_detail
        });
    } catch (error) {
        console.error('❌ Erro MP cartão:', error);
        res.status(500).json({ error: 'Erro: ' + error.message });
    }
});

app.post('/api/webhook', async (req, res) => {
    try {
        console.log('📝 Webhook recebido');
        const { data, type } = req.body;

        if (type === 'payment' && data?.id) {
            const paymentId = data.id;
            if (PaymentService) {
                try {
                    const payment = await PaymentService.get({ id: paymentId });
                    if (payment.status === 'approved') {
                        // Usa a função centralizada: atualiza status + envia email (uma única vez)
                        await confirmarPagamentoEEnviarEmail(paymentId);
                        console.log('✅ Webhook processado:', paymentId);
                    }
                } catch (error) {
                    console.error('❌ Erro webhook:', error);
                }
            }
        }
        res.json({ received: true });
    } catch (error) {
        console.error('❌ Erro webhook:', error);
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== FUNÇÃO CENTRAL: CONFIRMAR PAGAMENTO + ENVIAR EMAIL =====
// ============================================
// Esta função é chamada SEMPRE que um pagamento é confirmado (via webhook, check-payment, ou manual).
// Garante que o email de confirmação seja enviado UMA ÚNICA vez.
async function confirmarPagamentoEEnviarEmail(paymentId) {
    if (!paymentId) return { ok: false, reason: 'sem payment_id' };

    try {
        // Busca pedido OU doação com esse payment_id
        const orders = await sql`SELECT * FROM orders WHERE payment_id = ${paymentId}`;
        const donations = await sql`SELECT * FROM donations WHERE payment_id = ${paymentId}`;

        const order = orders[0] || null;
        const donation = donations[0] || null;

        if (!order && !donation) {
            return { ok: false, reason: 'pagamento nao encontrado' };
        }

        const registro = order || donation;
        const tipoRegistro = order ? 'order' : 'donation';

        // Se já foi aprovado E email já foi enviado, não faz nada
        if (registro.status === 'approved' && registro.email_sent) {
            return { ok: true, already_confirmed: true, email_already_sent: true };
        }

        // Atualiza status para 'approved' (se ainda não está)
        if (registro.status !== 'approved') {
            if (tipoRegistro === 'order') {
                await sql`UPDATE orders SET status = 'approved' WHERE payment_id = ${paymentId}`;
            } else {
                await sql`UPDATE donations SET status = 'approved' WHERE payment_id = ${paymentId}`;
            }
            console.log(`✅ Status atualizado para 'approved': ${paymentId}`);
        }

        // Envia email SE ainda não foi enviado
        if (!registro.email_sent && transporter) {
            let emailEnviado = false;

            if (tipoRegistro === 'order') {
                let itemsArr = [];
                try { itemsArr = typeof registro.items === 'string' ? JSON.parse(registro.items) : (registro.items || []); } catch {}

                emailEnviado = await enviarEmailCompra({
                    email: registro.user_email,
                    nome: registro.user_name,
                    items: itemsArr,
                    total: registro.total,
                    data: new Date(),
                    paymentId: paymentId
                });
            } else {
                emailEnviado = await enviarEmailDizimoOferta({
                    email: registro.user_email,
                    nome: registro.user_name,
                    tipo: registro.type,
                    valor: registro.amount,
                    data: new Date(),
                    paymentId: paymentId
                });
            }

            if (emailEnviado) {
                // Marca email_sent = true para não enviar de novo
                if (tipoRegistro === 'order') {
                    await sql`UPDATE orders SET email_sent = true WHERE payment_id = ${paymentId}`;
                } else {
                    await sql`UPDATE donations SET email_sent = true WHERE payment_id = ${paymentId}`;
                }
                console.log(`📧 Email de confirmação enviado para: ${registro.user_email}`);
                return { ok: true, email_sent: true };
            } else {
                console.log(`⚠️ Falha ao enviar email para: ${registro.user_email}`);
                return { ok: true, email_sent: false };
            }
        }

        return { ok: true, email_already_sent: !registro.email_sent ? false : true };
    } catch (error) {
        console.error('❌ Erro em confirmarPagamentoEEnviarEmail:', error.message);
        return { ok: false, error: error.message };
    }
}

app.get('/api/check-payment/:paymentId', async (req, res) => {
    try {
        if (!PaymentService) return res.status(500).json({ error: 'MP não configurado' });

        const payment = await PaymentService.get({ id: req.params.paymentId });

        // Se foi aprovado, dispara a confirmação + email
        if (payment.status === 'approved') {
            await confirmarPagamentoEEnviarEmail(req.params.paymentId);
        }

        res.json({
            id: payment.id,
            status: payment.status,
            status_detail: payment.status_detail
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

app.post('/api/update-payment-status', async (req, res) => {
    try {
        const { payment_id, status } = req.body;
        await sql`UPDATE orders SET status = ${status} WHERE payment_id = ${payment_id}`;
        await sql`UPDATE donations SET status = ${status} WHERE payment_id = ${payment_id}`;

        // Se marcou como approved, dispara email também (caso de confirmação manual no admin)
        if (status === 'approved') {
            await confirmarPagamentoEEnviarEmail(payment_id);
        }

        res.json({ message: 'Status atualizado' });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ============================================
// ===== PIX DIRETO (TRANSFERÊNCIA SEM MERCADO PAGO) =====
// ============================================
// Esta rota NÃO usa Mercado Pago. Gera um QR Code PIX estático (BR Code)
// com a chave PIX da igreja. O usuário paga direto na conta da igreja (sem taxa).
// Como não há webhook bancário, o usuário anexa o comprovante OU o admin confirma manualmente.
//
// Para configurar a chave PIX da igreja, vá em Configurações no admin e salve 'pix_key'.
app.post('/api/create-pix-direct', async (req, res) => {
    try {
        const { amount, description, name, email, phone, type } = req.body;

        if (!amount || parseFloat(amount) <= 0) {
            return res.status(400).json({ error: 'Valor inválido' });
        }

        // Busca a chave PIX configurada nas settings
        const pixKeyRow = await sql`SELECT value FROM site_settings WHERE key = 'pix_key'`;
        const pixKey = pixKeyRow[0]?.value || '';

        if (!pixKey) {
            return res.status(400).json({
                error: 'Chave PIX não configurada. Peça ao administrador para configurar a chave PIX da igreja em Configurações.'
            });
        }

        // Busca nome do recebedor configurado (opcional)
        const receiverRow = await sql`SELECT value FROM site_settings WHERE key = 'pix_receiver_name'`;
        const receiverName = receiverRow[0]?.value || 'IGREJA NOVA JERUSALEM CABUCU';

        // Busca cidade configurada (opcional)
        const cityRow = await sql`SELECT value FROM site_settings WHERE key = 'pix_city'`;
        const city = cityRow[0]?.value || 'NOVA IGUACU';

        const valor = parseFloat(amount);
        const valorStr = valor.toFixed(2);

        // Gera o BR Code (PIX Copia e Cola) estático
        // Formato EMV padrão BR Code
        const pixCode = gerarBRCodePix({
            pixKey,
            amount: valor,
            receiverName,
            city,
            description: description || ''
        });

        // Gera QR Code como base64 usando a API pública qrserver.com
        // (alternativa: usar biblioteca 'qrcode' no package.json)
        const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(pixCode)}`;

        // Salva o pedido/doação como 'pending' com payment_id único
        const paymentId = `PIX-DIRECT-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;

        if (type === 'donation') {
            await sql`
                INSERT INTO donations (user_name, user_email, user_phone, type, amount, payment_id, payment_method, status)
                VALUES (${name || 'Anônimo'}, ${email || ''}, ${phone || ''}, ${description || 'dizimo'}, ${valor}, ${paymentId}, 'pix', 'pending')
            `;
        } else {
            // Para vendas, salva como order pendente (sem itens porque é genérico)
            await sql`
                INSERT INTO orders (user_name, user_email, user_phone, items, total, payment_id, payment_method, status)
                VALUES (${name || 'Cliente'}, ${email || ''}, ${phone || ''}, '[]', ${valor}, ${paymentId}, 'pix', 'pending')
            `;
        }

        // Notifica o pastor: PIX direto pendente pra confirmar
        const tipoLabel = type === 'donation' ? (description || 'Doação') : 'Compra NJ Store';
        enviarPushParaRole('pastor',
            '💰 PIX Pendente - R$ ' + valorStr,
            `${name || 'Cliente'} · ${tipoLabel} · Aguardando confirmação`,
            { url: '/admin', section: 'pix' }
        ).catch(() => {});

        res.json({
            payment_id: paymentId,
            status: 'pending',
            pix_code: pixCode,
            qr_code_url: qrUrl,
            pix_key: pixKey,
            receiver_name: receiverName,
            amount: valorStr,
            message: 'Após fazer a transferência PIX, você receberá a confirmação por email assim que o pagamento for identificado.'
        });
    } catch (error) {
        console.error('❌ Erro PIX direto:', error);
        res.status(500).json({ error: error.message });
    }
});

// Rota para o admin confirmar manualmente um PIX direto (quando ver na conta)
app.post('/api/confirm-pix-direct', async (req, res) => {
    try {
        const { payment_id } = req.body;
        if (!payment_id) return res.status(400).json({ error: 'payment_id é obrigatório' });

        // Marca como approved e envia email
        const resultado = await confirmarPagamentoEEnviarEmail(payment_id);
        res.json(resultado);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Função para gerar BR Code (PIX Copia e Cola) estático no padrão EMV
function gerarBRCodePix({ pixKey, amount, receiverName, city, description }) {
    // ===== Sanitiza todos os campos para ASCII puro (sem acento, sem caractere especial) =====
    // O BR Code exige apenas caracteres ASCII imprimíveis (0x20 a 0x7E)
    function sanitize(str) {
        if (!str) return '';
        return String(str)
            .normalize('NFD')                                    // separa acentos das letras
            .replace(/[\u0300-\u036f]/g, '')                     // remove acentos
            .replace(/[^a-zA-Z0-9 @\-_.;:()/]/g, '')             // remove qualquer caractere não permitido
            .toUpperCase()
            .trim();
    }

    const cleanName = sanitize(receiverName).substring(0, 25) || 'RECEBEDOR';
    const cleanCity = sanitize(city).substring(0, 15) || 'BRASIL';
    const cleanKey = String(pixKey).trim();
    const cleanDesc = description ? sanitize(description).substring(0, 40) : '';

    // Helper: calcula CRC16-CCITT (polinômio 0x1021, valor inicial 0xFFFF) - padrão BR Code
    function crc16(payload) {
        let crc = 0xFFFF;
        for (let i = 0; i < payload.length; i++) {
            crc ^= payload.charCodeAt(i) << 8;
            for (let j = 0; j < 8; j++) {
                if (crc & 0x8000) {
                    crc = (crc << 1) ^ 0x1021;
                } else {
                    crc = crc << 1;
                }
                crc &= 0xFFFF;
            }
        }
        return crc.toString(16).toUpperCase().padStart(4, '0');
    }

    // Helper: formata campo ID + tamanho (2 dígitos) + valor
    function field(id, value) {
        const len = String(value.length).padStart(2, '0');
        return id + len + value;
    }

    // ===== Campo 26: Merchant Account Information (PIX) =====
    // Estrutura: 26 + tamanho + (GUI + chave + descrição)
    const gui = field('00', 'br.gov.bcb.pix');           // 00: GUI do BACEN
    const key = field('01', cleanKey);                   // 01: chave PIX
    // Campo 02 (descrição) só é adicionado se tiver conteúdo
    // IMPORTANTE: alguns bancos rejeitam descrição com mais de 25 caracteres
    const desc = cleanDesc ? field('02', cleanDesc) : '';
    const merchantAccount = field('26', gui + key + desc);

    // ===== Campo 54: Transaction Amount (R$ 0.00) =====
    // Formato: ponto decimal, 2 casas decimais
    const amountField = amount > 0 ? field('54', amount.toFixed(2)) : '';

    // ===== Campo 62: Additional Data Field Template =====
    const additionalData = field('62', field('05', '***'));

    // ===== Monta payload SEM o CRC =====
    // ID 00: Payload Format Indicator = "01" (obrigatório)
    // ID 01: Point of Initiation Method
    //   "11" = QR Code ESTÁTICO (pagador pode mudar o valor) ← USAR ESSE
    //   "12" = QR Code DINÂMICO (valor fixo, exige URL de location no campo 26)
    // Para QR Code estático com chave PIX simples (pessoa física/igreja), usamos "11".
    // Antes estava "12" que causava rejeição em vários bancos.
    const payloadSemCrc =
        field('00', '01') +              // Payload Format Indicator (obrigatório)
        field('01', '11') +              // Point of Initiation Method = ESTÁTICO
        merchantAccount +                // Campo 26: dados do PIX
        field('52', '0000') +            // Merchant Category Code (0000 = não especificado)
        field('53', '986') +             // Transaction Currency: 986 = BRL (Real)
        amountField +                    // Campo 54: valor (apenas se > 0)
        field('58', 'BR') +              // Country Code: BR
        field('59', cleanName) +         // Merchant Name (máx 25 chars)
        field('60', cleanCity) +         // Merchant City (máx 15 chars)
        additionalData +                 // Campo 62: additional data
        '6304';                          // ID 63 + length 04 (CRC16)

    const crc = crc16(payloadSemCrc);
    return payloadSemCrc + crc;
}

// ============================================
// ===== SERVE HTML =====
// ============================================

app.use(express.static('public'));
app.use('/uploads', express.static('public/uploads'));

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('/login', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

app.get('/admin', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.get('/departamento', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'departamento.html'));
});

app.get('/secretaria', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'secretaria.html'));
});

// ============================================
// ===== INICIAR =====
// ============================================

app.listen(PORT, () => {
    console.log('');
    console.log('🔥 NJ Cabuçu rodando na porta ' + PORT);
    console.log('🌐 ' + BASE_URL);
    console.log('');
    console.log('📋 Credenciais: pastor@njcabucu.com / admin123');
    console.log('');
    console.log('💰 Mercado Pago: ' + (process.env.MP_ACCESS_TOKEN ? '✅' : '⚠️'));
    console.log('📧 Email: ' + (transporter ? '✅' : '⚠️'));
    console.log('');
});
