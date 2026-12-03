import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { NativeTabs } from 'expo-router/native-tabs';
import { useTabBarStyle } from '@/ui';

export default function TabsLayout() {
  const tabBar = useTabBarStyle();
  return (
    <NativeTabs {...tabBar}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>Orders</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf="bell.badge"
          src={<NativeTabs.Trigger.VectorIcon family={MaterialIcons} name="notifications" />}
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="menu">
        <NativeTabs.Trigger.Label>Menu</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf="list.bullet.rectangle"
          src={<NativeTabs.Trigger.VectorIcon family={MaterialIcons} name="menu-book" />}
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="earnings">
        <NativeTabs.Trigger.Label>Earnings</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf="indianrupeesign.circle"
          src={<NativeTabs.Trigger.VectorIcon family={MaterialIcons} name="payments" />}
        />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="outlet">
        <NativeTabs.Trigger.Label>Outlet</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          sf="storefront"
          src={<NativeTabs.Trigger.VectorIcon family={MaterialIcons} name="storefront" />}
        />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
