import java.util.List;
import java.util.Scanner;

public class TerminalHandler implements GameUI {
    static Scanner scanner = new Scanner(System.in);
    public boolean askContinue() {
        String in;
        while (true) {
            System.out.print("Would you wanna play(Y/n): ");
            in = scanner.nextLine();
            if (in.equalsIgnoreCase("N")) {
                return false;
            }
            else if (in.equalsIgnoreCase("Y")) {
                return true;
            }
            else {
                System.out.println("Invalid input. Try again.");
            }
        }
    }
    public String retrieveName(int n) {
        System.out.printf("Enter name of Player %d: ",n+1);
        return scanner.nextLine();
    }
    public void sendEndMsg(boolean win, int bidders, int target, int[] points, int[] scores, Player[] players) {
        System.out.println("Team "+bidders+"("+players[bidders].getName()+","+players[2+bidders].getName()
                            +(win?") won":") lost")+" bid with target "+target+" with points "+points[bidders]+":"+points[1-bidders]);
        System.out.println("Current score - (0)->"+scores[0]+":"+scores[1]+"<-(1)");
    }
    public void sendWinMsg(Player winner) {
        System.out.println("Hand won by "+winner.getName());
    }
    public void sendPairMsg(Player player, char trumpSuite) {
        System.out.println(player.getName() + " revealed the Pair (K+Q) of trump (" + trumpSuite + ")!");
    }
    public void sendGameOverMsg(int winningTeam, int[] scores, Player[] players, int roundsPlayed) {
        System.out.println("=== MATCH OVER ===");
        if (winningTeam == -1) {
            System.out.println("Match ended in a draw after " + roundsPlayed + " rounds!");
        } else {
            System.out.println("Team " + winningTeam + " (" + players[winningTeam].getName() + ", "
                    + players[2 + winningTeam].getName() + ") won the match after " + roundsPlayed + " rounds!");
        }
        System.out.println("Final score - (0)->" + scores[0] + ":" + scores[1] + "<-(1)");
    }
    public static void showCards(List<Card> cards,String s) {
        System.out.println(s);
        for (Card card : cards) {
            System.out.printf(card + " ");
        }
        System.out.println();
    }
    public int chooseOption(List<Card> hand, char firstPlay, Trump trump, String name,
                            boolean rev, Card[] cards, int startPlayer, int n, List<Card> used) {
        boolean noMatch = (firstPlay != 'N');
        int choice = -1;
        showCards(hand,"Your ("+name+") hand: ");
        for(int i = 0; i < hand.size() && noMatch; i++) {
            noMatch = (firstPlay != hand.get(i).getSuite());
        }
        for(int i = 0; i < hand.size(); i++) {
            if (firstPlay == 'N' ||noMatch || hand.get(i).getSuite() == firstPlay) {
                System.out.print(" "+i+"   ");
            }
            else {
                System.out.print("     ");
            }
        }
        System.out.println();
        if(n>0) {
            System.out.print("Hand played: ");
            for(int i = 0; i < n; i++) {
                System.out.print(cards[(startPlayer+i)%4] + " ");
            }
            System.out.println();
        }
        if(!trump.checkHidden()) {
            System.out.print("The trump is: ");
            String trumpLabel = trump.isNoTrump() ? "No Trump (J)" : String.valueOf(trump.getSuite());
            System.out.printf("%s\t%s\n",trumpLabel,rev?"Reversed":"Not Reversed");
        }
        if(used.size()>=4) {
            System.out.println("Enter L for Last hand");
        }
        if(noMatch && trump.checkHidden()) {
            System.out.println("Enter T for Trump");
        }
        while(choice==-1) {
            System.out.print("Enter choice(0-"+(hand.size()-1)+" or L or T): ");
            String in = scanner.nextLine();
            if(in.equalsIgnoreCase("T")) {
                if(noMatch && trump.checkHidden()) {
                    choice = 8;
                }
                else{
                    System.out.println("Trump invalid in this move");
                }
                continue;
            }
            else if(in.equalsIgnoreCase("L")) {
                if(used.size()>=4) {
                    List<Card> last = used.subList(used.size()-4,used.size());
                    System.out.print("Last hand: ");
                    for(Card i:last) {
                        System.out.print(i+" ");
                    }
                    System.out.println();
                }
                else{
                    System.out.println("Last hand not available in this move");
                }
                continue;
            }
            try {
                int k = Integer.parseInt(in);
                if(k>=0 && k<hand.size() && (firstPlay=='N' || noMatch || hand.get(k).getSuite()==firstPlay)) {
                    choice = k;
                }
                else {
                    System.out.println("Invalid choice");
                }
            }
            catch(NumberFormatException e) {
                System.out.println("Invalid choice");
            }
        }
        return choice;
    }
    public int retrieveBid(int start, List<Card> cards, String name) {
        showCards(cards,"Your ("+name+") hand: ");
        while (true) {
            System.out.printf("Enter bid(%d-28/P to pass): ",start);
            String in = scanner.nextLine();
            if(in.equalsIgnoreCase("P")) {
                return 0;
            }
            else {
                try {
                    int k = Integer.parseInt(in);
                    if(k<=28 && k>=start) {
                        return k;
                    }
                    else {
                        System.out.println("Invalid bid");
                    }
                }
                catch(NumberFormatException e) {
                    System.out.println("Invalid bid");
                }
            }
        }
    }
    public void sendAllPlayersPassedMsg() {
        System.out.println("All players passed! hence restarting the game");
    }

    public void sendInvalidRoundMsg() {
        System.out.println("Game invalid since one player has no point cards or has all jacks or has all same suite cards");
    }

    public Trump setTrump(List<Card> cards, String name) {
        char s;
        showCards(cards,"Your ("+name+") hand: ");
        while(true) {
            System.out.print("Set your suite(S/D/H/C/J for No Trump): ");
            try {
                s = scanner.nextLine().toUpperCase().charAt(0);
                if(s=='S' || s=='D' || s=='H' || s=='C' || s=='J') {
                    break;
                }
                System.out.println("Invalid input");
            }
            catch(Exception e) {
                System.out.println("Invalid choice");
            }
        }
        while(true) {
            System.out.print("Set reverse(Y/n): ");
            String r = scanner.nextLine();
            if(r.equalsIgnoreCase("Y")) {
                return new Trump(s,true);
            }
            else if(r.equalsIgnoreCase("N")){
                return new Trump(s, false);
            }
            else {
                System.out.println("Invalid input");
            }
        }
    }
    public boolean askDouble(int nextStake, List<Card> hand, String name, int bid) {
        String action = switch (nextStake) {
            case 2 -> "Double";
            case 4 -> "Redouble";
            case 6 -> "Full Set";
            default -> "Raise to " + nextStake;
        };
        showCards(hand, "Your (" + name + ") hand: ");
        while (true) {
            System.out.printf("Current bid is %d. Do you want to %s (%d points)? (Y/n): ", bid, action, nextStake);
            String in = scanner.nextLine().trim();
            if (in.equalsIgnoreCase("Y")) {
                return true;
            } else if (in.equalsIgnoreCase("N")) {
                return false;
            } else {
                System.out.println("Invalid input. Try again.");
            }
        }
    }
}
