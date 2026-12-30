import java.util.List;
import java.util.Scanner;

public class TerminalHandler {
    static Scanner scanner = new Scanner(System.in);
    public static boolean askContinue() {
        String in;
        in = scanner.nextLine();
        return !(in.equals("N") || in.equals("n"));
    }
    public static String retrieveName(int n) {
        System.out.printf("Enter name of Player %d: ",n+1);
        return scanner.nextLine();
    }
    public static int retrieveBid(int start, List<Card> cards) {
        System.out.println("Your hand: ");
        System.out.printf("%c %c %c %c\n",
                cards.get(0).getFace(),
                cards.get(1).getFace(),
                cards.get(2).getFace(),
                cards.get(3).getFace());
        System.out.printf("%c %c %c %c\n",
                cards.get(0).getSuite(),
                cards.get(1).getSuite(),
                cards.get(2).getSuite(),
                cards.get(3).getSuite());
        System.out.printf("Enter bid(%d-28/P): ",start);
        String in = scanner.nextLine();
        if(in.equals("P")) {
            return 0;
        }
        return Integer.parseInt(in);
    }
    public static void sendAllPlayersPassedMsg() {
        System.out.println("All players passed!, hence restarting the game");
    }
    public static Trump setTrump() {
        System.out.print("Set your suite(S/D/H/C): ");
        char s = scanner.nextLine().charAt(0);
        System.out.print("Set reverse(Y/n)");
        char r = scanner.nextLine().charAt(0);
        if(r == 'Y' || r == 'y') {
            return new Trump(s,true);
        }
        else {
            return new Trump(s, false);
        }
    }
}
