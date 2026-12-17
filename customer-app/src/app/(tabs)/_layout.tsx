import { NativeTabs } from 'expo-router/native-tabs';
import { useTabBarStyle } from '@/ui';

export default function TabsLayout() {
  const tabBar = useTabBarStyle();
  return (
    <NativeTabs {...tabBar}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>Delivery</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon src={require('../../../assets/brand/tabs/delivery.png')} renderingMode="template" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="search">
        <NativeTabs.Trigger.Label>Search</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon src={require('../../../assets/brand/tabs/search.png')} renderingMode="template" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="orders">
        <NativeTabs.Trigger.Label>Orders</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon src={require('../../../assets/brand/tabs/orders.png')} renderingMode="template" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="account">
        <NativeTabs.Trigger.Label>Account</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon src={require('../../../assets/brand/tabs/account.png')} renderingMode="template" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
