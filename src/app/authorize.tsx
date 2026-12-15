import { router } from 'expo-router';
import { useEffect } from 'react';
import { View, Text } from 'react-native';
import { markBack } from '@/ui/backClaim';

/**
 * Facebook sends the login back to fb<appId>://authorize. The browser session already read it;
 * if the router also opens this address, step straight back to where the scorer was.
 */
export default function AuthorizeReturn() {
  useEffect(() => {
    markBack();
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, []);
  return <View style={{flex:1,alignItems:"center",justifyContent:"center"}}><Text>Returning from Facebook… Check login status in Settings.</Text></View>;
}
