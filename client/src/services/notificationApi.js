import { apiSlice } from './apiSlice.js';

export const notificationApi = apiSlice.injectEndpoints({
  endpoints: (builder) => ({
    getMyNotifications: builder.query({
      query: ({ limit = 12 } = {}) => ({
        url: '/notifications',
        params: { limit },
      }),
      providesTags: ['Notification'],
    }),
    markNotificationRead: builder.mutation({
      query: (notificationId) => ({
        url: `/notifications/${notificationId}/read`,
        method: 'PATCH',
      }),
      invalidatesTags: ['Notification'],
    }),
    markAllNotificationsRead: builder.mutation({
      query: () => ({
        url: '/notifications/read-all',
        method: 'POST',
      }),
      invalidatesTags: ['Notification'],
    }),
    getAdminBroadcasts: builder.query({
      query: ({ limit = 20 } = {}) => ({
        url: '/notifications/admin/broadcasts',
        params: { limit },
      }),
      providesTags: ['Notification'],
    }),
    createAdminBroadcast: builder.mutation({
      query: (payload) => ({
        url: '/notifications/admin/broadcasts',
        method: 'POST',
        body: payload,
      }),
      invalidatesTags: ['Notification'],
    }),
  }),
});

export const {
  useGetMyNotificationsQuery,
  useMarkNotificationReadMutation,
  useMarkAllNotificationsReadMutation,
  useGetAdminBroadcastsQuery,
  useCreateAdminBroadcastMutation,
} = notificationApi;
