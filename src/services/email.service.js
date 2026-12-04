const nodemailer = require("nodemailer");
const env = require("../config/env");

let transporter = null;

function getTransporter() {
  if (!env.smtpHost) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.smtpHost,
      port: env.smtpPort,
      secure: env.smtpSecure,
      auth: env.smtpUser ? { user: env.smtpUser, pass: env.smtpPass } : undefined,
    });
  }
  return transporter;
}

function isEmailConfigured() {
  return Boolean(env.smtpHost);
}

async function sendMail({ to, subject, text, html }) {
  const mailer = getTransporter();
  if (!mailer) {
    return { delivered: false, reason: "SMTP not configured" };
  }

  try {
    const info = await mailer.sendMail({
      from: env.smtpFrom,
      to,
      subject,
      text,
      html,
    });
    return { delivered: true, messageId: info.messageId };
  } catch (error) {
    console.error("Email delivery failed", error.message);
    return { delivered: false, reason: error.message };
  }
}

async function sendWelcomeEmail(user) {
  return sendMail({
    to: user.email,
    subject: "Welcome to Digital Heroes",
    text: `Hi ${user.name}, your Digital Heroes account is ready.`,
    html: `<p>Hi ${user.name},</p><p>Your Digital Heroes account is ready.</p>`,
  });
}

async function sendPasswordResetEmail(user, resetUrl) {
  return sendMail({
    to: user.email,
    subject: "Reset your Digital Heroes password",
    text: `Reset your password using this link: ${resetUrl}`,
    html: `<p>Reset your password using the link below:</p><p><a href="${resetUrl}">${resetUrl}</a></p>`,
  });
}

async function sendOrderConfirmationEmail(user, order) {
  return sendMail({
    to: user.email,
    subject: `Order ${order.order_number} confirmed`,
    text: `Thanks ${user.name}, your order ${order.order_number} has been received.`,
    html: `<p>Thanks ${user.name},</p><p>Your order <strong>${order.order_number}</strong> has been received.</p>`,
  });
}

async function sendProofStatusEmail(user, proof, status, feedback = "") {
  return sendMail({
    to: user.email,
    subject: `Proof v${proof.version} ${status.replaceAll("_", " ")}`,
    text: `Proof version ${proof.version} is now ${status}. ${feedback}`,
    html: `<p>Proof version <strong>${proof.version}</strong> is now <strong>${status}</strong>.</p><p>${feedback}</p>`,
  });
}

async function sendOrderStatusEmail(user, order, status) {
  return sendMail({
    to: user.email,
    subject: `Order ${order.order_number} update`,
    text: `Your order ${order.order_number} is now ${status}.`,
    html: `<p>Your order <strong>${order.order_number}</strong> is now <strong>${status}</strong>.</p>`,
  });
}

module.exports = {
  sendMail,
  isEmailConfigured,
  sendWelcomeEmail,
  sendPasswordResetEmail,
  sendOrderConfirmationEmail,
  sendProofStatusEmail,
  sendOrderStatusEmail,
};
