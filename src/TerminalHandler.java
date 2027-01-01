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
    private static boolean isForbiddenTrump(Card c, Trump trump, Card winningCard) {
        if (c.getSuite() != trump.getSuite()) return false;
        if (!trump.getReverse()) {
            return c.getPriority() < winningCard.getPriority();
        } else {
            return c.getPriority() > winningCard.getPriority();
        }
    }
    public int chooseOption(List<Card> hand, char firstPlay, Trump trump, String name,
                            boolean rev, Card[] cards, int startPlayer, int n, List<Card> used, Card winningCard) {
        Card lockedCard = trump.getLockedCard();
        boolean noMatch = (firstPlay != 'N');
        int choice = -1;
        showCards(hand,"Your ("+name+") hand: ");
        for(int i = 0; i < hand.size() && noMatch; i++) {
            if (hand.get(i) != lockedCard && firstPlay == hand.get(i).getSuite()) {
                noMatch = false;
                break;
            }
        }
        boolean restrictTrump = !trump.checkHidden()
                && !trump.isNoTrump()
                && winningCard != null
                && winningCard.getSuite() == trump.getSuite()
                && firstPlay != trump.getSuite()
                && noMatch;
        if (restrictTrump) {
            boolean hasLegalNonForbidden = false;
            for (Card c : hand) {
                if (c != lockedCard && !isForbiddenTrump(c, trump, winningCard)) {
                    hasLegalNonForbidden = true;
                    break;
                }
            }
            if (!hasLegalNonForbidden) {
                restrictTrump = false;
            }
        }
        for(int i = 0; i < hand.size(); i++) {
            Card c = hand.get(i);
            if (c != lockedCard
                    && (firstPlay == 'N' || noMatch || c.getSuite() == firstPlay)
                    && (!restrictTrump || !isForbiddenTrump(c, trump, winningCard))) {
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
        if(lockedCard != null && hand.contains(lockedCard)) {
            System.out.println("Your 7th card (" + lockedCard + ") is locked until trump is revealed");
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
                if(k>=0 && k<hand.size() && hand.get(k) != lockedCard
                        && (firstPlay=='N' || noMatch || hand.get(k).getSuite()==firstPlay)) {
                    if (restrictTrump && isForbiddenTrump(hand.get(k), trump, winningCard)) {
                        System.out.println(trump.getReverse() ? "Cannot over-trump" : "Cannot under-trump");
                    } else {
                        choice = k;
                    }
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

    public void sendNoTrumpSuiteCancelMsg(Player bidder, boolean isSeventhCard) {
        if (isSeventhCard) {
            System.out.println("Round cancelled: " + bidder.getName() + "'s 7th card is their only card of the trump suite");
        } else {
            System.out.println("Round cancelled: " + bidder.getName() + " has no cards of the trump suite");
        }
    }

    public void sendTrumpNeverOpenedMsg() {
        System.out.println("Round cancelled: trump was never opened during the round");
    }

    public void sendSeventhCardMsg(Player bidder, Card seventhCard) {
        System.out.println("[" + bidder.getName() + " only] Your 7th card trump is: " + seventhCard
                + " - locked until trump is revealed");
    }

    public Trump setTrump(List<Card> cards, String name) {
        char s;
        showCards(cards,"Your ("+name+") hand: ");
        while(true) {
            System.out.print("Set your suite(S/D/H/C/J for No Trump/7 for 7th Card): ");
            try {
                s = scanner.nextLine().toUpperCase().charAt(0);
                if(s=='S' || s=='D' || s=='H' || s=='C' || s=='J' || s=='7') {
                    break;
                }
                System.out.println("Invalid input");
            }
            catch(Exception e) {
                System.out.println("Invalid choice");
            }
        }
        if (s == '7') {
            return new Trump(s, false);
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
    public int askSingleHand(List<Card> hand, String name) {
        showCards(hand, "Your (" + name + ") hand: ");
        while (true) {
            System.out.print("Do you want to play Single Hand (win all 8 tricks for 3 points)? (Y/n): ");
            String in = scanner.nextLine().trim();
            if (in.equalsIgnoreCase("N")) {
                return 0;
            } else if (in.equalsIgnoreCase("Y")) {
                while (true) {
                    System.out.print("Reverse Single Hand? (Y/n): ");
                    String r = scanner.nextLine().trim();
                    if (r.equalsIgnoreCase("Y")) {
                        return 2;
                    } else if (r.equalsIgnoreCase("N")) {
                        return 1;
                    } else {
                        System.out.println("Invalid input. Try again.");
                    }
                }
            } else {
                System.out.println("Invalid input. Try again.");
            }
        }
    }
    public void sendSingleHandEndMsg(boolean win, boolean reverse, Player singlePlayer, int[] scores, Player[] players) {
        String label = reverse ? "Reverse Single Hand" : "Single Hand";
        System.out.println(singlePlayer.getName() + (win ? " won " : " lost ") + label + " (3 points)!");
        System.out.println("Current score - (0)->" + scores[0] + ":" + scores[1] + "<-(1)");
    }
}
