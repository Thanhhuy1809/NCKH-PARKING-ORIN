/**
 * Push Notification Service using Firebase Cloud Messaging (FCM)
 * Mock implementation for Sprint 3.
 */

class PushNotificationService {
  constructor() {
    this.isConfigured = !!process.env.FCM_SERVER_KEY;
  }

  /**
   * Send notification to a specific user
   * @param {string} userId - User ID to receive notification
   * @param {string} title - Notification title
   * @param {string} body - Notification body
   * @param {object} data - Additional data payload
   */
  async sendToUser(userId, title, body, data = {}) {
    if (!this.isConfigured) {
      console.log(`[FCM Mock] Sent to User ${userId}: ${title} - ${body}`, data);
      return { success: true, mock: true };
    }

    // Actual FCM logic would go here
    try {
      console.log(`[FCM] Sending push notification to User ${userId}...`);
      // const fcmToken = await getUserToken(userId);
      // await admin.messaging().send({ token: fcmToken, notification: { title, body }, data });
      return { success: true };
    } catch (error) {
      console.error("[FCM] Error sending push notification:", error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Send notification to a topic
   */
  async sendToTopic(topic, title, body, data = {}) {
    if (!this.isConfigured) {
      console.log(`[FCM Mock] Sent to Topic ${topic}: ${title} - ${body}`, data);
      return { success: true, mock: true };
    }

    try {
      // await admin.messaging().sendToTopic(topic, { notification: { title, body }, data });
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }
}

module.exports = new PushNotificationService();
