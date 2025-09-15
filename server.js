import 'dotenv/config';
import process from 'node:process';
import express from 'express';
import axios from 'axios';
import cors from 'cors';
import { Resend } from 'resend';

const app = express();
app.use(cors());
app.use(express.json());

// Load Yoco configuration
let YocoSecretKey = '';
try {
    YocoSecretKey = process.env.VITE_YOCO_SECRET_KEY || '';
    if (!YocoSecretKey.length) throw new Error('ENV validation failed');
    if (YocoSecretKey.startsWith('sk_test_')) console.warn('⚠️ WARNING: Using TEST key in production');
    process.env.NODE_ENV === 'production' && !YocoSecretKey.startsWith('sk_live_') &&
        console.error('🔴 CRITICAL: Production server using non-live key');
} catch (error) {
    console.error('💀 FATAL: Payment config validation failed');
    process.exit(1);
}

console.log('🔐 Payment Gateway Active');
console.log('• Yoco Live Mode:', YocoSecretKey.startsWith('sk_live_'));

// Initialize Resend
const resend = new Resend(process.env.RESEND_API_KEY);

// Email sending handler
async function sendOrderConfirmation(req, res) {
    const {
        customerEmail,
        orderNumber,
        customerName,
        items,
        totalAmount,
        shippingAddress,
        paymentMethod
    } = req.body;

    console.log('📧 Received email request for order:', orderNumber);

    if (!customerEmail || !orderNumber) {
        return res.status(400).json({
            success: false,
            error: 'Email and order number are required'
        });
    }

    try {
        // Format order items for email
        const itemsList = items.map(item =>
            `<tr>
        <td>${item.name}</td>
        <td>${item.quantity || 1}</td>
        <td>R${(item.price || 0).toFixed(2)}</td>
        <td>R${((item.price || 0) * (item.quantity || 1)).toFixed(2)}</td>
      </tr>`
        ).join('');

        const { data, error } = await resend.emails.send({
            from: 'GlamNest <onboarding@resend.dev>',
            to: customerEmail,
            subject: `Order Confirmation - #${orderNumber}`,
            html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #333; text-align: center;">🎉 Thank You for Your Order!</h2>
          <p>Dear ${customerName || 'Valued Customer'},</p>
          <p>Your order has been confirmed and is being processed. Here are your order details:</p>
          
          <h3>📋 Order Summary</h3>
          <p><strong>Order Number:</strong> ${orderNumber}</p>
          <p><strong>Order Date:</strong> ${new Date().toLocaleDateString()}</p>
          
          <h3>🛍️ Order Items</h3>
          <table style="width: 100%; border-collapse: collapse; margin: 16px 0;">
            <thead>
              <tr style="background-color: #f8f9fa;">
                <th style="text-align: left; padding: 8px; border-bottom: 2px solid #ddd;">Item</th>
                <th style="text-align: center; padding: 8px; border-bottom: 2px solid #ddd;">Qty</th>
                <th style="text-align: right; padding: 8px; border-bottom: 2px solid #ddd;">Price</th>
                <th style="text-align: right; padding: 8px; border-bottom: 2px solid #ddd;">Total</th>
              </tr>
            </thead>
            <tbody>
              ${itemsList}
            </tbody>
          </table>
          
          <div style="background-color: #f8f9fa; padding: 16px; border-radius: 4px; margin: 16px 0;">
            <p style="text-align: right; font-size: 18px; font-weight: bold;">
              Total Amount: <span style="color: #28a745;">R${totalAmount?.toFixed(2) || '0.00'}</span>
            </p>
          </div>
          
          <h3>🚚 Shipping Information</h3>
          <p><strong>Shipping Address:</strong></p>
          <p>${shippingAddress?.firstName || ''} ${shippingAddress?.lastName || ''}<br>
          ${shippingAddress?.address || ''}<br>
          ${shippingAddress?.city || ''}${shippingAddress?.state ? ', ' + shippingAddress.state : ''} ${shippingAddress?.zip || ''}<br>
          ${shippingAddress?.country || 'South Africa'}</p>
          
          <p><strong>Payment Method:</strong> ${paymentMethod || 'Credit/Debit Card'}</p>
          
          <hr style="border: none; border-top: 1px solid #eee; margin: 24px 0;">
          
          <p style="color: #666; font-size: 14px;">
            Thank you for shopping with GlamNest! We'll notify you when your order ships.<br>
            If you have any questions, please reply to this email.
          </p>
          
          <p style="color: #999; font-size: 12px; text-align: center;">
            © 2024 GlamNest. All rights reserved.
          </p>
        </div>
      `
        });

        if (error) {
            console.error('❌ Email sending failed:', error);
            return res.status(500).json({
                success: false,
                error: 'Failed to send confirmation email'
            });
        }

        console.log('✅ Email sent successfully:', data);
        res.status(200).json({
            success: true,
            message: 'Confirmation email sent successfully',
            emailId: data.id
        });

    } catch (error) {
        console.error('❌ Email sending error:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to send email'
        });
    }
}

// Checkout creation handlers
async function checkoutCreateHandler(req, res) {
    const { amount, currency = 'ZAR' } = req.body;
    console.log('📝 Received checkout request:', { amount, currency });

    if (!amount || amount < 2) {
        return res.status(400).json({
            success: false,
            error: 'Amount is required and must be at least R2'
        });
    }

    const amountInCents = Math.round(amount);
    const protocol = process.env.NODE_ENV === 'production' ? 'https' : 'http';
    const baseUrl = process.env.FRONTEND_URL || `${protocol}://localhost:5173`;

    const payload = {
        amount: amountInCents,
        currency: currency,
        successUrl: `${baseUrl}/payment-success`,
        cancelUrl: `${baseUrl}/payment-cancelled`,
        failureUrl: `${baseUrl}/payment-failed`
    };

    try {
        const response = await axios.post(
            'https://payments.yoco.com/api/checkouts',
            payload, {
                headers: {
                    Authorization: `Bearer ${YocoSecretKey}`,
                    'Content-Type': 'application/json',
                },
                timeout: 30000,
            }
        );

        res.status(200).json({
            success: true,
            checkoutId: response.data.id,
            redirectUrl: response.data.redirectUrl,
        });

    } catch (error) {
        console.error('❌ Checkout creation failed:', error.response ? error.response.data : error.message);
        res.status(500).json({
            success: false,
            error: 'Failed to create checkout session'
        });
    }
}

// API endpoints
app.post('/checkout/create', checkoutCreateHandler);
app.post('/create-checkout', checkoutCreateHandler); // Legacy endpoint
app.post('/send-confirmation-email', sendOrderConfirmation);

// Health check endpoint
app.get('/health', (req, res) => {
    res.json({
        status: 'OK',
        timestamp: new Date().toISOString(),
        service: 'Yoco Checkout API',
        environment: process.env.NODE_ENV || 'development'
    });
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
    console.log(`🚀 Payment API running on http://localhost:${PORT}`);
    console.log(`• Environment: ${process.env.NODE_ENV || 'development'}`);
    console.log(`• Frontend URL: ${process.env.FRONTEND_URL || 'http://localhost:5173'}`);
});