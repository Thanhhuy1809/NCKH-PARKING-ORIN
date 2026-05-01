import 'package:flutter/material.dart';
import '../constants/app_colors.dart';

class NotificationsScreen extends StatefulWidget {
  const NotificationsScreen({super.key});

  @override
  State<NotificationsScreen> createState() => _NotificationsScreenState();
}

class _NotificationsScreenState extends State<NotificationsScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tabController;

  final List<_NotifItem> _notifications = [
    _NotifItem(
      iconType: _NotifIconType.parking,
      title: 'Xe 51G-12345 đã vào bãi đỗ xe',
      body: 'Vị trí: Tầng B2, Khu A. Chúc bạn có một ngày làm việc hiệu quả.',
      time: '10 PHÚT TRƯỚC',
      isUnread: true,
      category: 'parking',
    ),
    _NotifItem(
      iconType: _NotifIconType.warning,
      title: 'Nhắc nhở: Xe bạn đã gửi 3 tiếng',
      body:
          'Vui lòng kiểm tra lại thời gian đỗ xe của bạn để tránh phát sinh thêm phí không mong muốn.',
      time: '30 PHÚT TRƯỚC',
      isUnread: true,
      hasAction: true,
      actionText: 'Thanh toán ngay',
      category: 'payment',
    ),
    _NotifItem(
      iconType: _NotifIconType.success,
      title: 'Thanh toán thành công 15,000đ',
      body: 'Giao dịch cho xe 51G-12345 tại ParkSmart Tower đã được xác nhận.',
      time: '2 GIỜ TRƯỚC',
      isUnread: false,
      category: 'payment',
    ),
    _NotifItem(
      iconType: _NotifIconType.info,
      title: 'Cập nhật ứng dụng phiên bản 2.4.0',
      body: 'Nhiều tính năng mới giúp bạn tìm chỗ đỗ xe nhanh hơn.',
      time: 'HÔM QUA',
      isUnread: false,
      category: 'system',
    ),
  ];

  int get _unreadCount => _notifications.where((n) => n.isUnread).length;

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 4, vsync: this);
  }

  @override
  void dispose() {
    _tabController.dispose();
    super.dispose();
  }

  void _markAllRead() {
    setState(() {
      for (final n in _notifications) {
        n.isUnread = false;
      }
    });
  }

  List<_NotifItem> _getFilteredList(int tabIndex) {
    switch (tabIndex) {
      case 1:
        return _notifications.where((n) => n.isUnread).toList();
      case 2:
        return _notifications.where((n) => n.category == 'payment').toList();
      case 3:
        return _notifications.where((n) => n.category == 'system').toList();
      default:
        return _notifications;
    }
  }

  @override
  Widget build(BuildContext context) {
    return SizedBox.expand(
      child: ColoredBox(
        color: AppColors.background,
        child: SafeArea(
          child: Column(
            children: [
              // Header
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 16, 20, 0),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text(
                      'Thông báo',
                      style: TextStyle(
                        fontSize: 24,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                    GestureDetector(
                      onTap: _markAllRead,
                      child: Text(
                        'Đọc tất cả',
                        style: TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w600,
                          color: AppColors.primary,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 12),

              // Tab bar
              TabBar(
                controller: _tabController,
                isScrollable: true,
                labelColor: AppColors.primary,
                unselectedLabelColor: AppColors.textSecondary,
                labelStyle: const TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                ),
                unselectedLabelStyle: const TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w500,
                ),
                indicatorColor: AppColors.primary,
                indicatorWeight: 3,
                tabAlignment: TabAlignment.start,
                padding: const EdgeInsets.symmetric(horizontal: 16),
                tabs: [
                  const Tab(text: 'Tất cả'),
                  Tab(
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Text('Chưa đọc'),
                        if (_unreadCount > 0) ...[
                          const SizedBox(width: 4),
                          Text(
                            '($_unreadCount)',
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w600,
                              color: AppColors.primary,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  const Tab(text: 'Thanh toán'),
                  const Tab(text: 'Hệ thống'),
                ],
              ),

              // Content
              Expanded(
                child: TabBarView(
                  controller: _tabController,
                  children: List.generate(4, (tabIndex) {
                    final items = _getFilteredList(tabIndex);
                    if (items.isEmpty) {
                      return _buildEmptyState();
                    }
                    return ListView.builder(
                      padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
                      itemCount: items.length,
                      itemBuilder: (context, index) {
                        return _buildNotificationItem(items[index]);
                      },
                    );
                  }),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildNotificationItem(_NotifItem item) {
    Color iconBg;
    Color iconColor;
    IconData icon;

    switch (item.iconType) {
      case _NotifIconType.parking:
        iconBg = AppColors.primary;
        iconColor = Colors.white;
        icon = Icons.local_parking;
        break;
      case _NotifIconType.warning:
        iconBg = AppColors.warning;
        iconColor = Colors.white;
        icon = Icons.warning_amber;
        break;
      case _NotifIconType.success:
        iconBg = AppColors.success;
        iconColor = Colors.white;
        icon = Icons.check_circle;
        break;
      case _NotifIconType.info:
        iconBg = AppColors.primary.withValues(alpha: 0.15);
        iconColor = AppColors.primary;
        icon = Icons.info_outline;
        break;
    }

    return Container(
      margin: const EdgeInsets.only(bottom: 4),
      padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 14),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Icon
          Container(
            width: 44,
            height: 44,
            decoration: BoxDecoration(color: iconBg, shape: BoxShape.circle),
            child: Icon(icon, color: iconColor, size: 22),
          ),
          const SizedBox(width: 12),
          // Content
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  item.title,
                  style: TextStyle(
                    fontSize: 14,
                    fontWeight: item.isUnread
                        ? FontWeight.bold
                        : FontWeight.w600,
                    color: AppColors.textPrimary,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  item.body,
                  style: const TextStyle(
                    fontSize: 13,
                    color: AppColors.textSecondary,
                    height: 1.3,
                  ),
                ),
                if (item.hasAction) ...[
                  const SizedBox(height: 10),
                  ElevatedButton(
                    onPressed: () {},
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppColors.primary,
                      foregroundColor: Colors.white,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(10),
                      ),
                      padding: const EdgeInsets.symmetric(
                        horizontal: 16,
                        vertical: 10,
                      ),
                      elevation: 0,
                      textStyle: const TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(item.actionText ?? ''),
                        const SizedBox(width: 4),
                        const Icon(Icons.arrow_forward, size: 16),
                      ],
                    ),
                  ),
                ],
                const SizedBox(height: 6),
                Text(
                  item.time,
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    color: AppColors.grey,
                    letterSpacing: 0.5,
                  ),
                ),
              ],
            ),
          ),
          // Unread dot
          if (item.isUnread)
            Container(
              width: 8,
              height: 8,
              margin: const EdgeInsets.only(top: 6),
              decoration: const BoxDecoration(
                color: AppColors.primary,
                shape: BoxShape.circle,
              ),
            ),
        ],
      ),
    );
  }

  Widget _buildEmptyState() {
    return Center(
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Icon(
            Icons.notifications_off_outlined,
            size: 64,
            color: AppColors.greyLight,
          ),
          const SizedBox(height: 16),
          const Text(
            'Không có thông báo mới',
            style: TextStyle(
              fontSize: 16,
              fontWeight: FontWeight.w600,
              color: AppColors.textSecondary,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            'Chúng tôi sẽ cập nhật cho bạn khi có tin tức mới nhất.',
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 13, color: AppColors.grey),
          ),
        ],
      ),
    );
  }
}

enum _NotifIconType { parking, warning, success, info }

class _NotifItem {
  final _NotifIconType iconType;
  final String title;
  final String body;
  final String time;
  bool isUnread;
  final bool hasAction;
  final String? actionText;
  final String category;

  _NotifItem({
    required this.iconType,
    required this.title,
    required this.body,
    required this.time,
    this.isUnread = false,
    this.hasAction = false,
    this.actionText,
    required this.category,
  });
}
